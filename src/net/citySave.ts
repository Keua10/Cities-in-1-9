import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  writeBatch,
} from 'firebase/firestore';
import { CHUNK_TILES, SCHEMA_VERSION } from '../core/constants';
import { chunkKey } from '../core/iso';
import { START_MONEY } from '../sim/simConstants';
import type { ChunkOverride, ChunkSnapshot } from '../world/world';
import { MAP_VERSION } from '../world/continent';
import { originKey, parseOriginKey, type Origin } from '../world/sites';
import type { Session } from './auth';
import { decodeOverride, encodeOverride } from './codec';
import { getFirebase } from './firebase';
import { emptyMacro, newSaveToken, type CityDoc, type MacroState } from './types';

/** 다른 기기가 이 도시를 가져갔을 때 던진다. */
export class ConflictError extends Error {
  constructor() {
    super('다른 기기에서 이 도시에 접속했습니다.');
  }
}

export class OfflineError extends Error {}

export interface LoadedCity {
  city: CityDoc;
  /** 청크 키("cx,cy") -> 오버레이. */
  overrides: Map<string, ChunkOverride>;
}

/** 트랜잭션 한 번에 넣는 청크 문서 수 상한. Firestore 한도(500)보다 낮게 잡는다. */
const MAX_CHUNKS_PER_SAVE = 200;

function chunkDocId(cx: number, cy: number): string {
  return `${cx}_${cy}`;
}

/**
 * 로그인한 학생의 도시를 불러온다. 없으면 그 자리에서 만든다.
 *
 * 도시 번호(cityIndex)는 meta/registry 의 nextIndex 에서 하나씩 받아간다.
 * 트랜잭션 안에서 처리하므로 두 학생이 동시에 처음 로그인해도 같은 번호를
 * 받지 않는다. 한 번 받은 번호는 절대 바뀌지 않는다 — 바뀌면 도시가 순간이동한다.
 */
export async function loadCity(session: Session): Promise<LoadedCity> {
  const fb = getFirebase();
  if (!fb) throw new OfflineError('서버 설정이 없습니다.');
  const { db } = fb;

  const cityRef = doc(db, 'cities', session.uid);
  const registryRef = doc(db, 'meta', 'registry');
  const token = newSaveToken();
  const now = Date.now();

  let needsWipe = false;
  const city = await runTransaction(db, async (tx) => {
    needsWipe = false;
    const citySnap = await tx.get(cityRef);

    if (citySnap.exists()) {
      const saved = citySnap.data() as Partial<CityDoc>;
      const merged = normalizeCity(saved, session, token, now);
      if (saved.mapVersion !== MAP_VERSION) {
        // 예전 지도(v1·v2)의 도시. 지도나 청크 크기가 바뀌었으므로 도시를 비우고
        // 시작 화면에서 자리를 새로 고르게 한다. 청크 문서는 트랜잭션 밖에서 지운다.
        // 예전 자리(origin)도 지운다 — 규칙은 지도 판이 올라갈 때만 이걸 허락한다.
        merged.macro = emptyMacro();
        merged.explored = [];
        merged.mapVersion = MAP_VERSION;
        delete merged.origin;
        tx.update(cityRef, {
          saveToken: token,
          updatedAt: now,
          macro: merged.macro,
          explored: [],
          mapVersion: MAP_VERSION,
          ...(saved.origin !== undefined ? { origin: deleteField() } : {}),
        });
        needsWipe = true;
        return merged;
      }
      // 접속 표식만 새로 박는다. 이 순간부터 예전 기기의 저장은 거부된다.
      tx.update(cityRef, { saveToken: token, updatedAt: now });
      return merged;
    }

    // 첫 로그인 — 도시 번호를 발급받는다.
    const registrySnap = await tx.get(registryRef);
    let cityIndex = 0;
    if (registrySnap.exists()) {
      cityIndex = Number(registrySnap.data().nextIndex ?? 0) || 0;
      tx.update(registryRef, { nextIndex: cityIndex + 1 });
    } else {
      tx.set(registryRef, { nextIndex: 1 });
    }

    const fresh: CityDoc = {
      schemaVersion: SCHEMA_VERSION,
      cityIndex,
      displayName: session.loginId,
      cityName: `${session.loginId}의 도시`,
      mapVersion: MAP_VERSION,
      explored: [],
      macro: emptyMacro(),
      saveToken: token,
      saveCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    tx.set(cityRef, fresh);
    return fresh;
  });

  if (needsWipe) await wipeChunks(session.uid);
  const overrides = needsWipe ? new Map<string, ChunkOverride>() : await loadOverrides(session.uid);
  return { city, overrides };
}

/** 예전 지도의 청크 수정분을 모두 지운다. 한 번에 400개씩. */
export async function wipeChunks(uid: string): Promise<void> {
  const fb = getFirebase();
  if (!fb) return;
  const snap = await getDocs(collection(fb.db, 'cities', uid, 'chunks'));
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = writeBatch(fb.db);
    for (const d of snap.docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
}

/* ---------------------------------------------------------------- *
 * 시작 자리
 * ---------------------------------------------------------------- */

/**
 * 자리 목록 문서. 지도 판마다 따로 둔다 — 청크 크기가 바뀌면 예전 "cx,cy" 는 다른
 * 자리를 가리키고, 규칙상 목록에서 지울 수도 없기 때문이다.
 */
const BASES_DOC = `bases_v${MAP_VERSION}`;

/** 자리를 잡지 못했을 때. 화면에 그대로 보여줄 문장을 담는다. */
export class ClaimError extends Error {}

/**
 * 이미 자리를 잡은 도시들의 기본 영역. 누구의 도시인지는 담지 않는다
 * (시작 화면은 막힌 곳만 보여주고 주인은 숨긴다).
 */
export async function loadClaimedOrigins(): Promise<Origin[]> {
  const fb = getFirebase();
  if (!fb) return [];
  const snap = await getDoc(doc(fb.db, 'meta', BASES_DOC));
  return parseOrigins(snap.exists() ? snap.data().origins : []);
}

function parseOrigins(raw: unknown): Origin[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => (typeof v === 'string' ? parseOriginKey(v) : null))
    .filter((o): o is Origin => o !== null);
}

/**
 * 고른 자리를 확정한다. 자리 목록(meta/bases)과 도시 문서를 한 트랜잭션에서
 * 고치므로, 두 학생이 동시에 가까운 자리를 골라도 한 명만 성공한다. 늦은
 * 쪽은 최신 목록으로 다시 검사해 ClaimError 를 받는다.
 *
 * check(claimed) 는 막히는 이유를 돌려준다(빈 문자열이면 통과).
 */
export async function claimOrigin(
  session: Session,
  origin: Origin,
  check: (claimed: readonly Origin[]) => string,
): Promise<Origin> {
  const fb = getFirebase();
  if (!fb) throw new OfflineError('서버 설정이 없습니다.');
  const { db } = fb;
  const basesRef = doc(db, 'meta', BASES_DOC);
  const cityRef = doc(db, 'cities', session.uid);
  return runTransaction(db, async (tx) => {
    const citySnap = await tx.get(cityRef);
    const basesSnap = await tx.get(basesRef);
    const mine = citySnap.exists() ? (citySnap.data() as Partial<CityDoc>).origin : undefined;
    const already = typeof mine === 'string' ? parseOriginKey(mine) : null;
    if (already) return already;
    const keys: string[] =
      basesSnap.exists() && Array.isArray(basesSnap.data().origins) ? basesSnap.data().origins : [];
    const reason = check(parseOrigins(keys));
    if (reason) throw new ClaimError(reason);
    const key = originKey(origin);
    if (basesSnap.exists()) tx.update(basesRef, { origins: [...keys, key] });
    else tx.set(basesRef, { origins: [key] });
    tx.update(cityRef, { origin: key, updatedAt: Date.now() });
    return origin;
  });
}

async function loadOverrides(uid: string): Promise<Map<string, ChunkOverride>> {
  const fb = getFirebase();
  if (!fb) return new Map();
  const snap = await getDocs(collection(fb.db, 'cities', uid, 'chunks'));
  const out = new Map<string, ChunkOverride>();

  for (const d of snap.docs) {
    const [cxText, cyText] = d.id.split('_');
    const cx = Number(cxText);
    const cy = Number(cyText);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
      console.warn('청크 문서 이름이 이상합니다:', d.id);
      continue;
    }
    const data = d.data() as Partial<{
      tiles: string;
      heights: string;
      build: string;
      roadLinks: string;
      pipes: string;
      pipeLinks: string;
      wires: string;
      bld: string;
      bornLo: string;
      bornHi: string;
    }>;
    const tiles = decodeOverride(data.tiles ?? null, CHUNK_TILES);
    const heights = decodeOverride(data.heights ?? null, CHUNK_TILES);
    const build = decodeOverride(data.build ?? null, CHUNK_TILES);
    const roadLinks = decodeOverride(data.roadLinks ?? null, CHUNK_TILES);
    const pipes = decodeOverride(data.pipes ?? null, CHUNK_TILES);
    const pipeLinks = decodeOverride(data.pipeLinks ?? null, CHUNK_TILES);
    const wires = decodeOverride(data.wires ?? null, CHUNK_TILES);
    const bld = decodeOverride(data.bld ?? null, CHUNK_TILES);
    const bornLo = decodeOverride(data.bornLo ?? null, CHUNK_TILES);
    const bornHi = decodeOverride(data.bornHi ?? null, CHUNK_TILES);
    if (!tiles && !heights && !build && !bld && !pipes && !roadLinks && !wires) continue;
    out.set(chunkKey(cx, cy), {
      tiles,
      heights,
      build,
      roadLinks,
      pipes,
      pipeLinks,
      wires,
      bld,
      bornLo,
      bornHi,
    });
  }
  return out;
}

export interface SavePatch {
  explored: string[];
  macro: MacroState;
  cityName: string;
}

/**
 * 바뀐 것만 저장한다.
 *
 * 저장 전에 도시 문서의 saveToken 을 확인해서, 그 사이 다른 기기가 접속했다면
 * ConflictError 를 던지고 아무것도 쓰지 않는다. 두 기기가 서로의 도시를
 * 덮어쓰면서 왔다 갔다 하는 걸 막는 장치다.
 */
/**
 * undefined 값을 가진 키를 떨궈낸다.
 *
 * Firestore 는 `ignoreUndefinedProperties` 를 켜지 않으면 undefined 필드가 하나만
 * 있어도 **저장 전체를 거부한다.** 실제로 `macro.transport = undefined` 하나 때문에
 * "맵 초기화" 저장이 매번 실패했고, 호출부가 예외를 삼키고 새로고침해서 예전 도시가
 * 그대로 돌아왔다 — 학생 눈에는 "초기화 버튼이 안 먹는다" 로만 보였다.
 *
 * 선택 필드는 `delete` 로 지우는 것이 원칙이지만(MacroSim.resetState), 한 군데라도
 * 빠뜨리면 같은 증상이 조용히 다시 생긴다. 저장 경계에서 한 번 더 거른다.
 */
function withoutUndefined<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (v !== undefined) out[key] = v;
  }
  return out as T;
}

export async function saveCity(
  uid: string,
  token: string,
  patch: SavePatch,
  chunks: readonly ChunkSnapshot[],
): Promise<void> {
  const fb = getFirebase();
  if (!fb) throw new OfflineError('서버 설정이 없습니다.');
  const { db } = fb;

  if (chunks.length > MAX_CHUNKS_PER_SAVE) {
    // 여기에 걸릴 일은 사실상 없지만, 걸리면 조용히 잘리는 대신 알고 넘어간다.
    console.warn(
      `한 번에 저장할 청크가 ${chunks.length}개입니다. ${MAX_CHUNKS_PER_SAVE}개씩 나눠 저장하세요.`,
    );
  }

  const cityRef = doc(db, 'cities', uid);
  const now = Date.now();
  const emptyChunks: string[] = [];

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(cityRef);
    if (!snap.exists()) throw new ConflictError();
    const data = snap.data() as Partial<CityDoc>;
    if (data.saveToken !== token) throw new ConflictError();

    tx.update(cityRef, {
      explored: patch.explored,
      macro: withoutUndefined(patch.macro),
      cityName: patch.cityName,
      saveCount: (Number(data.saveCount) || 0) + 1,
      updatedAt: now,
    });

    for (const chunk of chunks.slice(0, MAX_CHUNKS_PER_SAVE)) {
      const id = chunkDocId(chunk.cx, chunk.cy);
      const tiles = encodeOverride(chunk.tiles);
      const heights = encodeOverride(chunk.heights);
      const build = encodeOverride(chunk.build);
      const roadLinks = encodeOverride(chunk.roadLinks);
      const pipes = encodeOverride(chunk.pipes);
      const pipeLinks = encodeOverride(chunk.pipeLinks ?? null);
      const wires = encodeOverride(chunk.wires);
      const bld = encodeOverride(chunk.bld);
      // 건물이 하나도 없으면 born 배열도 통째로 비어 있다. 그때는 저장하지 않고,
      // 불러올 때 255 로 채운 배열을 되살린다(world.setPersistedOverrides).
      const bornLo = encodeOverride(chunk.bornLo);
      const bornHi = encodeOverride(chunk.bornHi);
      if (!tiles && !heights && !build && !bld && !pipes && !roadLinks && !wires) {
        // 고쳤다가 원래대로 되돌린 청크. 문서를 남길 이유가 없다.
        emptyChunks.push(id);
        continue;
      }
      tx.set(doc(db, 'cities', uid, 'chunks', id), {
        tiles,
        heights,
        build,
        roadLinks,
        pipes,
        pipeLinks,
        wires,
        bld,
        bornLo,
        bornHi,
        updatedAt: now,
      });
    }
  });

  // 빈 청크 정리는 실패해도 게임에 영향이 없으므로 트랜잭션 밖에서 조용히 한다.
  for (const id of emptyChunks) {
    try {
      await deleteDoc(doc(db, 'cities', uid, 'chunks', id));
    } catch {
      /* 다음 저장 때 다시 지워진다 */
    }
  }
}

/**
 * 2단계까지 저장된 도시는 macro.money 가 0 이고 틱도 0 이다. 그대로 두면
 * 3.1단계에서 시작하자마자 파산 상태가 되므로, 아직 한 번도 시뮬레이션이
 * 돌지 않은 도시에만 시작 자금을 넣어준다.
 */
function normalizeMacro(saved: Partial<MacroState> | undefined): MacroState {
  const merged: MacroState = { ...emptyMacro(), ...(saved ?? {}) };
  if (!Number.isFinite(merged.money)) merged.money = START_MONEY;
  if (!Number.isFinite(merged.tick)) merged.tick = 0;
  if (merged.tick === 0 && merged.money === 0) merged.money = START_MONEY;
  return merged;
}

/**
 * 예전 버전으로 저장된 문서에 빠진 필드가 있어도 게임이 죽지 않게 채운다.
 * 스키마를 바꿀 때는 SCHEMA_VERSION 을 올리고 여기에 변환을 추가한다.
 */
function normalizeCity(
  saved: Partial<CityDoc>,
  session: Session,
  token: string,
  now: number,
): CityDoc {
  return {
    schemaVersion: Number(saved.schemaVersion) || SCHEMA_VERSION,
    cityIndex: Number(saved.cityIndex) || 0,
    displayName: saved.displayName ?? session.loginId,
    cityName: saved.cityName ?? `${session.loginId}의 도시`,
    ...(typeof saved.origin === 'string' ? { origin: saved.origin } : {}),
    ...(typeof saved.mapVersion === 'number' ? { mapVersion: saved.mapVersion } : {}),
    explored: Array.isArray(saved.explored) ? saved.explored : [],
    macro: normalizeMacro(saved.macro),
    ...(saved.adminOrder && typeof saved.adminOrder.id === 'string'
      ? { adminOrder: saved.adminOrder }
      : {}),
    saveToken: token,
    saveCount: Number(saved.saveCount) || 0,
    createdAt: Number(saved.createdAt) || now,
    updatedAt: now,
  };
}

/**
 * 도시를 비우고 시작 자리까지 다시 고르게 한다(관리자 지시 relocate 를 이 기기가 실행).
 *
 * 한 트랜잭션에서
 *  - 자리 목록(meta/bases_vN)에서 내 자리를 빼고(다른 학생이 쓸 수 있게),
 *  - 도시 문서의 origin 을 지우고 macro 를 새 도시로 바꾸며 지시를 실행했다고 적고,
 *  - 공개 정보의 영토를 비운다(남의 지도에 옛 땅이 남지 않게).
 * 규칙은 도시 문서에 relocate 지시가 남아 있을 때만 이것을 허락한다.
 * 끝나면 청크 수정분을 지운다. 새로고침하면 시작 화면에서 자리를 고른다.
 */
export async function relocateCity(uid: string, orderId: string): Promise<void> {
  const fb = getFirebase();
  if (!fb) throw new OfflineError('서버 설정이 없습니다.');
  const { db } = fb;
  const cityRef = doc(db, 'cities', uid);
  const basesRef = doc(db, 'meta', BASES_DOC);
  const publicRef = doc(db, 'public', uid);
  await runTransaction(db, async (tx) => {
    const citySnap = await tx.get(cityRef);
    const basesSnap = await tx.get(basesRef);
    const publicSnap = await tx.get(publicRef);
    if (!citySnap.exists()) throw new Error('도시가 없습니다.');
    const city = citySnap.data() as Partial<CityDoc>;
    if (city.adminOrder?.kind !== 'relocate' || city.adminOrder.id !== orderId)
      throw new Error('자리 다시 고르기 지시가 없습니다.');
    const now = Date.now();
    const mine = typeof city.origin === 'string' ? city.origin : null;
    const keys: string[] =
      basesSnap.exists() && Array.isArray(basesSnap.data().origins) ? basesSnap.data().origins : [];
    if (mine && keys.includes(mine))
      tx.update(basesRef, { origins: keys.filter((k) => k !== mine) });
    tx.update(cityRef, {
      macro: { ...emptyMacro(), adminOrderDone: orderId },
      explored: [],
      updatedAt: now,
      ...(mine ? { origin: deleteField() } : {}),
    });
    if (publicSnap.exists()) tx.update(publicRef, { owned: [], units: [], updatedAt: now });
  });
  await wipeChunks(uid);
}
