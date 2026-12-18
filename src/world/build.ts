import { CHUNK_SIZE, OVERRIDE_NONE } from '../core/constants';
import { chunkIndexOf } from '../core/iso';
import { civicCell, ROAD_CELL_BASE, zoneCell } from '../render/atlas';
import { isWater } from './terrain';
import { COST_ROAD } from '../sim/config/macro';
import type { Chunk, World } from './world';

/**
 * 2단계: 지형과 별개인 "지은 것" 레이어.
 * 저장 ID 0~4는 기존 도시 호환성을 위해 고정한다. 공항 표면은 뒤에만 추가한다.
 */
export const Build = {
  /** 아무것도 안 지음. OVERRIDE_NONE(255) 과 반드시 같아야 한다. */
  None: 255,
  Road: 0,
  ZoneR: 1,
  ZoneC: 2,
  ZoneI: 3,
  Civic: 4,
  /** 공항 확장: 기존 build 배열을 그대로 사용한다. */
  Runway: 5,
  Taxiway: 6,
} as const;

export type BuildId = (typeof Build)[keyof typeof Build];
export const BUILD_NONE: typeof OVERRIDE_NONE = Build.None;

export const BUILD_LABELS: Record<number, string> = {
  [Build.Road]: '도로',
  [Build.ZoneR]: '주거지구',
  [Build.ZoneC]: '상업지구',
  [Build.ZoneI]: '공업지구',
  [Build.Civic]: '공공시설',
  [Build.Runway]: '공항 활주로',
  [Build.Taxiway]: '공항 유도로',
};

export const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

export function isRoad(v: number): boolean {
  return v === Build.Road;
}

export function isZone(v: number): boolean {
  return v === Build.ZoneR || v === Build.ZoneC || v === Build.ZoneI;
}

export function isAirfieldSurface(v: number): boolean {
  return v === Build.Runway || v === Build.Taxiway;
}

/** 도로 연결 마스크(0~15). */
export function roadMask(world: World, tx: number, ty: number): number {
  let mask = 0;
  for (let d = 0; d < 4; d++) {
    const dir = DIRS[d];
    if (world.roadsConnected(tx, ty, tx + dir[0], ty + dir[1])) mask |= 1 << d;
  }
  return mask;
}

/** Runway stays runway-only; taxiway may visually connect into runway. */
export function airfieldMask(world: World, tx: number, ty: number, value: number): number {
  let mask = 0;
  for (let d = 0; d < 4; d++) {
    const [dx, dy] = DIRS[d];
    const next = world.sampleBuild(tx + dx, ty + dy);
    const connected =
      value === Build.Runway
        ? next === Build.Runway
        : next === Build.Taxiway || next === Build.Runway;
    if (connected) mask |= 1 << d;
  }
  return mask;
}

export function hasRoadAccess(world: World, tx: number, ty: number): boolean {
  for (const dir of DIRS) {
    if (world.sampleBuild(tx + dir[0], ty + dir[1]) === Build.Road) return true;
  }
  return false;
}

export interface PlaceResult {
  ok: boolean;
  reason: string;
  /**
   * 지을 수는 있지만 제대로 돌아가지 않을 때의 경고 (수정사항 3).
   * 예: 도로에 닿지 않은 시설은 세워지되 가동되지 않는다.
   */
  warning?: string;
}

const OK: PlaceResult = { ok: true, reason: '' };
const SILENT: PlaceResult = { ok: false, reason: '' };

function exploredOk(world: World, tx: number, ty: number): boolean {
  return world.isExplored(chunkIndexOf(tx), chunkIndexOf(ty));
}

/* ---------------- 다리 ---------------- */

/** 다리 상판이 수면보다 높은 단수. */
export const BRIDGE_CLEARANCE = 1;
/** 다리 한 칸 값 = 도로 칸값 × 이 배수. */
export const BRIDGE_COST_MUL = 8;
/** 한 번에 건널 수 있는 물 폭(칸). 이보다 넓은 바다는 다리로 못 건넌다. */
export const BRIDGE_MAX_SPAN = 16;

/** 이 칸에 도로를 놓는 값. 물 위면 다리 값. */
export function roadCostAt(world: World, tx: number, ty: number): number {
  return isWater(world.getTile(tx, ty)) ? COST_ROAD * BRIDGE_COST_MUL : COST_ROAD;
}

/** 이미 놓인 다리 칸인가(물 위 도로). */
export function isBridge(world: World, tx: number, ty: number): boolean {
  return world.getBuild(tx, ty) === Build.Road && isWater(world.getTile(tx, ty));
}

/**
 * 도로가 놓였을 때의 높이. 아직 다리가 없는 물 칸은 상판 높이(수면 + BRIDGE_CLEARANCE)로 본다.
 * 그래야 미리보기와 실제 배치가 같은 판정을 받는다.
 */
export function roadHeightAt(world: World, tx: number, ty: number): number {
  const h = world.sampleHeight(tx, ty);
  return isWater(world.getTile(tx, ty)) && world.getBuild(tx, ty) !== Build.Road
    ? h + BRIDGE_CLEARANCE
    : h;
}

/** (tx, ty) 를 지나는 축(0 = 동서, 1 = 남북) 방향으로 이어진 물 칸 수. */
function waterSpan(world: World, tx: number, ty: number, axis: number): number {
  const [dx, dy] = axis === 0 ? [1, 0] : [0, 1];
  let n = 1;
  for (const sgn of [1, -1]) {
    for (let k = 1; k <= BRIDGE_MAX_SPAN; k++) {
      if (!isWater(world.getTile(tx + dx * sgn * k, ty + dy * sgn * k))) break;
      n++;
    }
  }
  return n;
}

export function canPlaceRoad(world: World, tx: number, ty: number): PlaceResult {
  if (!exploredOk(world, tx, ty)) return { ok: false, reason: '아직 개척하지 않은 땅입니다' };
  if (world.getBuild(tx, ty) === Build.Road) return SILENT;
  if (isWater(world.getTile(tx, ty))) {
    // 물 위 = 다리. 두 축 중 하나라도 건널 만한 폭이어야 한다.
    if (
      waterSpan(world, tx, ty, 0) > BRIDGE_MAX_SPAN &&
      waterSpan(world, tx, ty, 1) > BRIDGE_MAX_SPAN
    )
      return { ok: false, reason: `다리는 물 폭 ${BRIDGE_MAX_SPAN}칸까지만 놓을 수 있습니다` };
  }
  return OK;
}

/**
 * 활주로/유도로는 도로처럼 드래그하지만 빈 육지에만 놓는다.
 * 기존 지구·시설을 자동으로 덮어쓰지 않아 공항 작업 중 도시가 지워지는 것을 막는다.
 */
export function canPlaceAirfieldSurface(
  world: World,
  tx: number,
  ty: number,
  value: number,
): PlaceResult {
  if (value !== Build.Runway && value !== Build.Taxiway) return SILENT;
  if (!exploredOk(world, tx, ty)) return { ok: false, reason: '아직 개척하지 않은 땅입니다' };
  if (isWater(world.getTile(tx, ty)))
    return { ok: false, reason: '물 위에는 공항 시설을 놓을 수 없습니다' };
  const cur = world.getBuild(tx, ty);
  if (cur === value) return SILENT;
  if (cur !== Build.None) return { ok: false, reason: '빈 땅에만 놓을 수 있습니다' };
  return OK;
}

/**
 * 도로와 그 연결을 어떻게 볼 것인가.
 *
 * 기본은 지금 세계 그대로다. 미리보기는 **아직 짓지 않은 계획선**까지 도로로
 * 쳐야 하므로(안 그러면 선 전체가 "여긴 도로가 아니다" 로 조용히 통과해서,
 * 초록불을 보고 확정한 뒤에야 비탈 때문에 안 지어진다) 그때만 다른 걸 넘긴다.
 */
export interface RoadProbe {
  road(tx: number, ty: number): boolean;
  linked(ax: number, ay: number, bx: number, by: number): boolean;
}

export function worldRoadProbe(world: World): RoadProbe {
  return {
    road: (tx, ty) => world.getBuild(tx, ty) === Build.Road,
    linked: (ax, ay, bx, by) => world.roadsConnected(ax, ay, bx, by),
  };
}

/** 아직 빈 도착 칸도 가상 도로로 검사해 배치/과금 전에 거부한다. */
export function canConnectRoads(
  world: World,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  probe: RoadProbe = worldRoadProbe(world),
): PlaceResult {
  if (Math.abs(ax - bx) + Math.abs(ay - by) !== 1 || !probe.road(ax, ay)) return SILENT;
  if (!exploredOk(world, ax, ay) || !exploredOk(world, bx, by))
    return { ok: false, reason: '아직 개척하지 않은 땅입니다' };
  const hOf = (x: number, y: number) => roadHeightAt(world, x, y);
  if (Math.abs(hOf(ax, ay) - hOf(bx, by)) > 1)
    return { ok: false, reason: '고도 차가 너무 커서 연결할 수 없습니다' };
  // 다리는 곧게만: 물 위 칸은 한 축으로만 이어지고, 그 축 방향 물 폭이 한도 안이어야 한다.
  const axisOf = ax === bx ? 1 : 0;
  for (const [x, y] of [
    [ax, ay],
    [bx, by],
  ]) {
    if (!isWater(world.getTile(x, y))) continue;
    for (let d = 0; d < 4; d++) {
      const nx = x + DIRS[d][0],
        ny = y + DIRS[d][1];
      if ((d & 1) !== axisOf && probe.linked(x, y, nx, ny))
        return { ok: false, reason: '다리 위에서는 꺾거나 갈라질 수 없습니다' };
    }
    if (waterSpan(world, x, y, axisOf) > BRIDGE_MAX_SPAN)
      return { ok: false, reason: `다리는 물 폭 ${BRIDGE_MAX_SPAN}칸까지만 놓을 수 있습니다` };
  }
  for (const [x, y, nx, ny] of [
    [ax, ay, bx, by],
    [bx, by, ax, ay],
  ]) {
    const h = hOf(x, y);
    let slopes = 0;
    let links = 0;
    let ups = 0;
    for (let d = 0; d < 4; d++) {
      const dx = x + DIRS[d][0],
        dy = y + DIRS[d][1];
      if (!((dx === nx && dy === ny) || probe.linked(x, y, dx, dy))) continue;
      links |= 1 << d;
      const dh = hOf(dx, dy) - h;
      if (dh === 0) continue;
      slopes |= 1 << d;
      if (dh > 0) ups++;
    }
    if (slopes && slopes & (slopes - 1) && slopes !== 5 && slopes !== 10)
      return { ok: false, reason: '한 칸이 여러 방향으로 비탈질 수 없습니다' };
    /*
     * 비탈진 칸은 **기울어진 축으로만** 이어진다 (수정사항 9).
     *
     * 램프는 한 칸이 통째로 한 축을 따라 기운 평면이다. 그 옆(직각 방향)으로
     * 길을 붙이면 두 도로의 높이가 칸 한복판에서 어긋나고, 화면에서는 길이
     * 공중에 떠 있거나 땅에 파묻힌 것으로 보인다. 그래서 램프 칸의 연결은
     * 기울기 축(동서 또는 남북) 위에서만 허용한다.
     */
    if (slopes) {
      const axis = slopes & 0b0101 ? 0b0101 : 0b1010;
      if (links & ~axis)
        return { ok: false, reason: '비탈진 도로는 기울어진 방향으로만 이을 수 있습니다' };
    }
    /*
     * 램프는 낮은 칸 하나가 통째로 진다(slope.ts). 그래서 한 칸이 두 방향으로
     * **올라갈** 수는 없다 — 그릇 바닥 모양은 한 평면으로 그릴 수 없고, 그리면
     * 도로 한복판이 다시 계단이 된다. 마주 보는 두 방향이라도 한쪽은 내려가야 한다.
     */
    if (ups > 1) return { ok: false, reason: '한 칸에서 양쪽으로 올라갈 수 없습니다' };
  }
  return OK;
}

export function canPlaceZone(world: World, tx: number, ty: number, zone: number): PlaceResult {
  if (!exploredOk(world, tx, ty)) return { ok: false, reason: '아직 개척하지 않은 땅입니다' };
  const land = world.landRule?.(chunkIndexOf(tx), chunkIndexOf(ty), 'zone');
  if (land) return { ok: false, reason: land };
  if (isWater(world.getTile(tx, ty)))
    return { ok: false, reason: '물 위에는 지구를 지정할 수 없습니다' };
  const cur = world.getBuild(tx, ty);
  if (cur === Build.Road || cur === Build.Runway || cur === Build.Taxiway || cur === Build.Civic)
    return { ok: false, reason: '기존 시설을 먼저 철거해야 합니다' };
  if (cur === zone) return SILENT;
  return OK;
}

export type TopResolver = (chunk: Chunk, index: number, tx: number, ty: number) => number;

export function makeTopResolver(world: World): TopResolver {
  return (chunk, index, tx, ty) => {
    const b = chunk.parcel.build ? chunk.parcel.build[index] : Build.None;
    if (b === Build.None) return chunk.tiles[index];
    if (b === Build.Road) return ROAD_CELL_BASE + roadMask(world, tx, ty);
    // 기존 terrain atlas 안에서 처리하므로 청크 draw-call 구조를 늘리지 않는다.
    if (b === Build.Runway || b === Build.Taxiway)
      return ROAD_CELL_BASE + airfieldMask(world, tx, ty, b);
    if (b >= Build.ZoneR && b <= Build.ZoneI) {
      return zoneCell(b - Build.ZoneR, hasRoadAccess(world, tx, ty));
    }
    if (b === Build.Civic) return civicCell(hasRoadAccess(world, tx, ty));
    return chunk.tiles[index];
  };
}

export function localIndex(lx: number, ly: number): number {
  return ly * CHUNK_SIZE + lx;
}
