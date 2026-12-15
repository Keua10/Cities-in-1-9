import { chunkKey } from '../../core/iso';
import type { MacroState } from '../../net/types';
import type { WarLink } from './armySystem';
import type { BattleEvent, Unit } from './army';

/**
 * 땅의 안정도 (2026-12-15 사용자 결정): 도시 자동 건설은 **안정된 땅** 에서만 된다.
 *
 * 안정되지 않은 땅
 *  1. 전선 — 전쟁 중(준비 포함)에
 *     - 적에게 점령당했거나 내가 점령한 청크와 그 둘레 FRONT_RADIUS,
 *     - 보이든 안 보이든 적 부대가 있는 곳 둘레 FRONT_RADIUS,
 *     - 적(상대 진영) 영토와 FRONT_RADIUS 안으로 맞닿은 내 땅(국경).
 *  2. 최근 전쟁터 — 교전·점령·폭격·미사일·상륙이 있었던 청크 둘레 SCAR_RADIUS 를
 *     STABLE_AFTER_MS(실제 24시간) 동안. 전쟁이 끝난 뒤에도 남는다.
 *
 * 전쟁터 기록(warScars)은 도시 저장에 들어간다: 청크 키 → 마지막 사건 시각(실제 ms).
 */

/** 전선으로 보는 거리(청크, 체비쇼프). */
export const FRONT_RADIUS = 3;
/** 전쟁터 기록이 번지는 거리(청크). */
export const SCAR_RADIUS = 2;
/** 전쟁터가 다시 안정되기까지(실제 시간). */
export const STABLE_AFTER_MS = 24 * 3_600_000;
/** 이보다 오래된 기록은 지운다. */
const SCAR_KEEP_MS = 3 * 24 * 3_600_000;
const SCAR_MAX = 4_000;

/** 전쟁터로 남는 사건. */
function scarKey(e: BattleEvent): string | null {
  switch (e.type) {
    case 'occupied':
    case 'engaged':
    case 'struck':
    case 'strike':
    case 'airRaid':
    case 'landed':
      return e.key;
    default:
      return null;
  }
}

/** 전투 사건을 전쟁터 기록에 남긴다. */
export function recordScars(
  macro: MacroState,
  events: readonly BattleEvent[],
  now = Date.now(),
): void {
  let changed = false;
  for (const e of events) {
    const key = scarKey(e);
    if (!key) continue;
    const scars = (macro.warScars ??= {});
    scars[key] = now;
    changed = true;
  }
  if (!changed) return;
  const scars = macro.warScars!;
  const keys = Object.keys(scars);
  if (keys.length <= SCAR_MAX / 2) return;
  for (const k of keys) if (now - scars[k] > SCAR_KEEP_MS) delete scars[k];
  const left = Object.keys(scars);
  if (left.length > SCAR_MAX) {
    left.sort((a, b) => scars[a] - scars[b]);
    for (const k of left.slice(0, left.length - SCAR_MAX)) delete scars[k];
  }
}

/** 전쟁 중인 청크 가운데 (cx,cy) 에서 r 안에 있는 것이 있는가. */
function near(keys: Iterable<string>, cx: number, cy: number, r: number): boolean {
  for (const k of keys) {
    const comma = k.indexOf(',');
    const x = Number(k.slice(0, comma));
    const y = Number(k.slice(comma + 1));
    if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) <= r) return true;
  }
  return false;
}

function nearUnit(units: readonly Unit[], cx: number, cy: number, r: number): boolean {
  for (const u of units) {
    if (u.state === 'training') continue;
    if (Math.max(Math.abs(u.cx - cx), Math.abs(u.cy - cy)) <= r) return true;
    const next = u.path[0];
    if (next && near([next], cx, cy, r)) return true;
  }
  return false;
}

/**
 * 이 청크가 안정되지 않은 이유. 안정되면 빈 문자열.
 * war 는 지금 진행 중인 전쟁 연결(없으면 평시).
 */
export function warUnrest(
  macro: MacroState,
  war: WarLink | null,
  cx: number,
  cy: number,
  now = Date.now(),
): string {
  if (war) {
    if (near(war.occupied.keys(), cx, cy, FRONT_RADIUS)) return '전선(점령지 근처)';
    if (nearUnit(war.enemy.units, cx, cy, FRONT_RADIUS)) return '전선(적 부대 근처)';
    if (near(war.enemy.owned, cx, cy, FRONT_RADIUS)) return '전선(적 영토와 맞닿음)';
  }
  const scars = macro.warScars;
  if (scars) {
    let latest = 0;
    for (let dy = -SCAR_RADIUS; dy <= SCAR_RADIUS; dy++)
      for (let dx = -SCAR_RADIUS; dx <= SCAR_RADIUS; dx++) {
        const at = scars[chunkKey(cx + dx, cy + dy)];
        if (at && at > latest) latest = at;
      }
    const left = latest + STABLE_AFTER_MS - now;
    if (latest && left > 0) return `최근 전쟁터(${Math.ceil(left / 3_600_000)}시간 뒤 안정)`;
  }
  return '';
}
