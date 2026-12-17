import { CHUNK_SIZE } from '../core/constants';
import { chunkIndexOf } from '../core/iso';
import { Build, canConnectRoads, DIRS, type RoadProbe } from '../world/build';
import { isWater, Terrain } from '../world/terrain';
import type { World } from '../world/world';
import { BLD_NONE } from './buildings';
import { COST_ROAD, COST_ZONE } from './config/macro';
import { FAC_GAS, FAC_WIND, facilityPowerDemand, POWER_SPECS, WIRE_COST } from './config/power';
import { FAC_CEMETERY, FAC_CREMATORIUM, FAC_INCINERATOR } from './config/sanitation';
import {
  DISCHARGE_RADIUS,
  FAC_GROUNDWATER,
  FAC_RIVER_PUMP,
  FAC_SEPTIC,
  FAC_TREATMENT,
  PIPE_COST,
  PIPE_SEWER,
  PIPE_WATER,
  WATER_SPECS,
} from './config/water';
import {
  FAC_FIRE,
  FAC_HOSPITAL,
  FAC_PARK,
  FAC_POLICE,
  FAC_SCHOOL,
  FACILITY_SPECS,
} from './facilities';
import { FACILITY_EMISSIONS } from './groundPollution';
import { edgeNeighbors } from './roadGraph';

/**
 * 도시 자동 건설 (2026-12-15 요청).
 *
 * 도시 레벨 6쯤이면 도시는 충분히 커졌고 관리가 버겁다. 내 땅의 **빈 청크** 를 고르면
 * 도로·지구·전기·상하수도·필수 시설까지 깔아 준다. 건물(집·가게·공장)은 평소처럼
 * 사람이 들어오며 자란다.
 *
 * 규칙
 *  - 고를 수 있는 곳: 탐사했고, 내 땅이고, **안정된 땅**(전선·최근 24시간 전쟁터가 아님,
 *    sim/military/stability.ts)이고, 지구·건물·시설·공사가 하나도 없는 청크.
 *    이미 지나가는 도로는 그대로 두고 새 도로망에 끼워 쓴다.
 *  - 새 도로망은 **기존 도로와 이어진 것만** 놓는다. 구역 테두리(또는 안)에 기존 도로가
 *    한 칸도 없으면 짓지 않는다.
 *  - 비용은 직접 지을 때와 똑같다(도로·지구·배관·전선 칸값 + 시설 건설비).
 *    시설은 평소처럼 공사 기간을 거쳐 완공된다.
 *  - 계획은 **세계를 건드리지 않고** 먼저 다 세운다. 미리보기와 실제 건설이 같은 계획을 쓴다.
 *
 * 배치
 *  - 도로: 전역 좌표 7칸 격자(서로 다른 자동 건설 구역의 격자가 맞물린다). 비탈 규칙은
 *    build.ts 의 canConnectRoads 를 그대로 써서, 기존 도로에서 출발해 이어지는 칸만 받는다.
 *  - 지구: 수도에서 먼 쪽 끝 21% 공업, 그 앞 띠는 상업(완충), 나머지는 주거 + 큰길가 상업.
 *    비율은 cityGen 과 같은 근거(R:C:I ≈ 64:15:21).
 *  - 오염 시설(가스 발전·소각·화장)은 공업 쪽, 그 둘레 지구는 주거가 되지 않게 한다.
 *  - 상하수관·전선은 도로 칸을 따라 깐다(격자 7칸 → 모든 칸이 관 4칸 안).
 *    상·하수관은 서로 닿아도 섞이지 않는다(water.ts, 피드백 2차).
 *  - 하수처리장은 물가에, 없으면 옆에 짧은 방류 수로를 판다(cityUtilities 와 같은 방식).
 *    하천 취수장은 방류구에서 DISCHARGE_RADIUS 밖에만 둔다.
 */

export const AUTO_BUILD_UNLOCK_LEVEL = 6;
/** 한 번에 고를 수 있는 구역 한 변(청크). */
export const AUTO_BUILD_MAX_SIDE = 3;

/** 격자 간격과 위상. 전역 좌표 기준이라 이웃 구역끼리 길이 맞는다. */
const GRID = 7;
const GRID_PHASE = 3;
/** 도로에서 이만큼까지 지구로 칠한다(3x3 건물이 들어가는 깊이). */
const ZONE_DEPTH = 3;

const SHARE_I = 0.21;
const SHARE_C = 0.145;
/** 공업 앞 상업 완충 띠가 차지하는 비율(나머지 상업은 큰길가에). */
const BUFFER_C = 0.08;

/**
 * 타일당 평균 정원(기반시설 크기를 잡는 값). 계층이 섞여 자란 뒤 기준으로 잡되, 처음부터
 * 너무 크게 잡으면 유지비만 나간다(점검: 2×2청크 60일 뒤 실제 수요의 약 1.5배).
 */
const CAP_PER_TILE = { r: 10, c: 8, i: 11 };
/** 기반시설 여유. */
const UTILITY_MARGIN = 1.3;

export interface AutoBuildSim {
  readonly cityLevel: number;
  readonly money: number;
  readonly territory: {
    isOwned(cx: number, cy: number): boolean;
    capitalRect(): { cx: number; cy: number; span: number };
  };
  readonly construction: {
    at(tx: number, ty: number): unknown;
    start(tx: number, ty: number, kind: number, cityLevel: number): string;
  };
  spend(amount: number): boolean;
  /** 전선·최근 전쟁터면 그 이유(sim/military/stability.ts). */
  warUnrest(cx: number, cy: number): string;
}

export interface ChunkRect {
  cx0: number;
  cy0: number;
  cx1: number;
  cy1: number;
}

export interface AutoFacility {
  tx: number;
  ty: number;
  kind: number;
  /** 하수처리장 옆에 파는 방류 수로 칸. */
  outlet?: [number, number];
}

export interface AutoBuildPlan {
  ok: boolean;
  reason: string;
  /** 지을 청크와 못 짓는 청크(이유). */
  chunks: { cx: number; cy: number; problem: string }[];
  roads: [number, number][];
  links: [number, number, number, number][];
  /** [tx, ty, Build.ZoneR|C|I] */
  zones: [number, number, number][];
  facilities: AutoFacility[];
  /** 관·전선을 깔 칸(새 도로 + 구역 안 기존 도로). */
  utilityTiles: [number, number][];
  /** 칸값 합(도로·지구·배관·전선). 시설값은 따로. */
  tileCost: number;
  facilityCost: number;
  cost: number;
}

const key = (x: number, y: number) => `${x},${y}`;
const linkKey = (ax: number, ay: number, bx: number, by: number) =>
  ax < bx || (ax === bx && ay < by) ? `${ax},${ay}|${bx},${by}` : `${bx},${by}|${ax},${ay}`;

/** 두 점(타일)이 걸친 청크 직사각형. 한 변은 AUTO_BUILD_MAX_SIDE 까지. */
export function chunkRectOf(
  a: { tx: number; ty: number },
  b: { tx: number; ty: number },
): ChunkRect {
  const ax = chunkIndexOf(a.tx),
    ay = chunkIndexOf(a.ty);
  const clamp = (from: number, to: number) =>
    Math.abs(to - from) < AUTO_BUILD_MAX_SIDE
      ? to
      : from + Math.sign(to - from) * (AUTO_BUILD_MAX_SIDE - 1);
  const bx = clamp(ax, chunkIndexOf(b.tx)),
    by = clamp(ay, chunkIndexOf(b.ty));
  return {
    cx0: Math.min(ax, bx),
    cy0: Math.min(ay, by),
    cx1: Math.max(ax, bx),
    cy1: Math.max(ay, by),
  };
}

/** 이 청크를 자동 건설할 수 없는 이유. 되면 빈 문자열. */
export function chunkProblem(world: World, sim: AutoBuildSim, cx: number, cy: number): string {
  if (!world.isExplored(cx, cy)) return '아직 개척하지 않은 땅';
  if (!sim.territory.isOwned(cx, cy)) return '내 땅이 아님';
  // 안정된 땅에서만: 전선이거나 최근에 전쟁이 난 곳은 안 된다.
  const unrest = sim.warUnrest(cx, cy);
  if (unrest) return unrest;
  let land = 0;
  const x0 = cx * CHUNK_SIZE,
    y0 = cy * CHUNK_SIZE;
  for (let y = y0; y < y0 + CHUNK_SIZE; y++)
    for (let x = x0; x < x0 + CHUNK_SIZE; x++) {
      const b = world.getBuild(x, y);
      if (b !== Build.None && b !== Build.Road) return '이미 지은 것이 있음';
      if (world.getBld(x, y) !== BLD_NONE) return '이미 지은 것이 있음';
      if (sim.construction.at(x, y)) return '공사 중인 곳이 있음';
      if (!isWater(world.getTile(x, y))) land++;
    }
  if (land < CHUNK_SIZE * CHUNK_SIZE * 0.25) return '땅이 너무 적음';
  return '';
}

/* ================================================================== *
 * 계획
 * ================================================================== */

export function planAutoBuild(world: World, sim: AutoBuildSim, rect: ChunkRect): AutoBuildPlan {
  const plan: AutoBuildPlan = {
    ok: false,
    reason: '',
    chunks: [],
    roads: [],
    links: [],
    zones: [],
    facilities: [],
    utilityTiles: [],
    tileCost: 0,
    facilityCost: 0,
    cost: 0,
  };
  if (sim.cityLevel < AUTO_BUILD_UNLOCK_LEVEL) {
    plan.reason = `도시 레벨 ${AUTO_BUILD_UNLOCK_LEVEL}에서 열립니다`;
    return plan;
  }

  /* ---------- 0. 구역 ---------- */
  const regionChunks = new Set<string>();
  for (let cy = rect.cy0; cy <= rect.cy1; cy++)
    for (let cx = rect.cx0; cx <= rect.cx1; cx++) {
      const problem = chunkProblem(world, sim, cx, cy);
      plan.chunks.push({ cx, cy, problem });
      if (!problem) regionChunks.add(key(cx, cy));
    }
  if (regionChunks.size === 0) {
    plan.reason = plan.chunks[0]?.problem
      ? `지을 수 있는 청크가 없습니다 · ${plan.chunks[0].problem}`
      : '지을 수 있는 청크가 없습니다';
    return plan;
  }
  const inRegion = (x: number, y: number) =>
    regionChunks.has(key(chunkIndexOf(x), chunkIndexOf(y)));
  const X0 = rect.cx0 * CHUNK_SIZE,
    Y0 = rect.cy0 * CHUNK_SIZE;
  const X1 = (rect.cx1 + 1) * CHUNK_SIZE - 1,
    Y1 = (rect.cy1 + 1) * CHUNK_SIZE - 1;
  const land = (x: number, y: number) => !isWater(world.getTile(x, y));
  const existingRoad = (x: number, y: number) => world.getBuild(x, y) === Build.Road;

  /* ---------- 1. 도로 ---------- */
  // 격자 후보. 기존 도로와 나란히 붙는 칸은 뺀다(옆으로 붙은 평행 도로가 생긴다).
  const cand = new Set<string>();
  for (let y = Y0; y <= Y1; y++)
    for (let x = X0; x <= X1; x++) {
      if (!inRegion(x, y) || !land(x, y) || existingRoad(x, y)) continue;
      const onCol = (((x - GRID_PHASE) % GRID) + GRID) % GRID === 0;
      const onRow = (((y - GRID_PHASE) % GRID) + GRID) % GRID === 0;
      if (!onCol && !onRow) continue;
      if (onRow && !onCol && (existingRoad(x, y - 1) || existingRoad(x, y + 1))) continue;
      if (onCol && !onRow && (existingRoad(x - 1, y) || existingRoad(x + 1, y))) continue;
      cand.add(key(x, y));
    }

  const accepted = new Set<string>();
  const links = new Set<string>();
  const probe: RoadProbe = {
    road: (x, y) => existingRoad(x, y) || accepted.has(key(x, y)),
    linked: (ax, ay, bx, by) =>
      world.roadsConnected(ax, ay, bx, by) || links.has(linkKey(ax, ay, bx, by)),
  };
  const tryLink = (ax: number, ay: number, bx: number, by: number): boolean => {
    if (probe.linked(ax, ay, bx, by)) return true;
    if (!canConnectRoads(world, ax, ay, bx, by, probe).ok) return false;
    links.add(linkKey(ax, ay, bx, by));
    plan.links.push([ax, ay, bx, by]);
    return true;
  };

  // 출발점: 구역 안의 기존 도로 + 구역 바로 바깥의 기존 도로.
  const queue: [number, number][] = [];
  const seen = new Set<string>();
  for (let y = Y0 - 1; y <= Y1 + 1; y++)
    for (let x = X0 - 1; x <= X1 + 1; x++) {
      if (!existingRoad(x, y)) continue;
      const inside = inRegion(x, y);
      let touches = inside;
      if (!inside) for (const [dx, dy] of DIRS) if (inRegion(x + dx, y + dy)) touches = true;
      if (!touches) continue;
      queue.push([x, y]);
      seen.add(key(x, y));
    }
  if (queue.length === 0) {
    plan.reason = '구역 테두리까지 기존 도로를 먼저 이어 주세요';
    return plan;
  }
  // 진입로: 테두리에 닿은 바깥 도로에서 곧게 들어와 가장 가까운 격자선까지 잇는다.
  const onGrid = (v: number) => (((v - GRID_PHASE) % GRID) + GRID) % GRID === 0;
  for (const [x, y] of queue) {
    if (inRegion(x, y)) continue;
    for (const [dx, dy] of DIRS) {
      let nx = x + dx,
        ny = y + dy;
      if (!inRegion(nx, ny)) continue;
      for (let step = 0; step < GRID + 1; step++) {
        if (!inRegion(nx, ny) || !land(nx, ny) || existingRoad(nx, ny)) break;
        cand.add(key(nx, ny));
        if (dx !== 0 ? onGrid(nx) : onGrid(ny)) break;
        nx += dx;
        ny += dy;
      }
    }
  }
  // 직진을 먼저 받도록 너비 우선. 비탈 규칙은 받을 때마다 양 끝에서 검사한다.
  for (let qi = 0; qi < queue.length; qi++) {
    const [x, y] = queue[qi];
    for (const [dx, dy] of DIRS) {
      const nx = x + dx,
        ny = y + dy;
      const k = key(nx, ny);
      if (seen.has(k) || !cand.has(k)) continue;
      accepted.add(k);
      if (!tryLink(x, y, nx, ny)) {
        accepted.delete(k);
        continue;
      }
      seen.add(k);
      plan.roads.push([nx, ny]);
      queue.push([nx, ny]);
    }
  }
  // 고리: 이미 받은 두 칸이 같은 격자선 위에서 맞닿았는데 안 이어졌으면 잇는다.
  for (const [x, y] of plan.roads)
    for (const [dx, dy] of DIRS) {
      const nx = x + dx,
        ny = y + dy;
      if (!probe.road(nx, ny) || probe.linked(x, y, nx, ny)) continue;
      if (!inRegion(nx, ny) && !existingRoad(nx, ny)) continue;
      // 격자선 방향으로만(나란한 두 줄을 옆으로 잇지 않는다).
      const rowLine = (((y - GRID_PHASE) % GRID) + GRID) % GRID === 0 && dy === 0;
      const colLine = (((x - GRID_PHASE) % GRID) + GRID) % GRID === 0 && dx === 0;
      if (!rowLine && !colLine) continue;
      tryLink(x, y, nx, ny);
    }
  if (plan.roads.length === 0) {
    plan.reason = '기존 도로에서 이어 갈 수 있는 길이 없습니다(물·비탈)';
    return plan;
  }
  const isRoad = (x: number, y: number) => existingRoad(x, y) || accepted.has(key(x, y));

  // 관·전선을 깔 칸: 새 도로 + 구역 안 기존 도로.
  const util: [number, number][] = [...plan.roads];
  for (let y = Y0; y <= Y1; y++)
    for (let x = X0; x <= X1; x++) if (inRegion(x, y) && existingRoad(x, y)) util.push([x, y]);
  plan.utilityTiles = util;

  /* ---------- 2. 지구 후보(도로에서 ZONE_DEPTH 안) ---------- */
  const depth = new Map<string, number>();
  {
    let frontier: [number, number][] = [];
    for (const [x, y] of util) frontier.push([x, y]);
    for (let d = 1; d <= ZONE_DEPTH; d++) {
      const next: [number, number][] = [];
      for (const [x, y] of frontier)
        for (const [dx, dy] of DIRS) {
          const nx = x + dx,
            ny = y + dy;
          const k = key(nx, ny);
          if (depth.has(k) || !inRegion(nx, ny) || !land(nx, ny) || isRoad(nx, ny)) continue;
          if (world.getBuild(nx, ny) !== Build.None) continue;
          depth.set(k, d);
          next.push([nx, ny]);
        }
      frontier = next;
    }
  }
  if (depth.size < 20) {
    plan.reason = '지구를 놓을 땅이 거의 없습니다';
    return plan;
  }

  // 수도에서 먼 쪽이 공업. 구역 중심 - 수도 중심 방향으로 투영한다.
  const cap = sim.territory.capitalRect();
  const capX = (cap.cx + cap.span / 2) * CHUNK_SIZE,
    capY = (cap.cy + cap.span / 2) * CHUNK_SIZE;
  let sx = 0,
    sy = 0;
  for (const k of depth.keys()) {
    const [x, y] = k.split(',').map(Number);
    sx += x;
    sy += y;
  }
  const midX = sx / depth.size,
    midY = sy / depth.size;
  let ux = midX - capX,
    uy = midY - capY;
  const ul = Math.hypot(ux, uy);
  if (ul < 1e-6) {
    ux = 1;
    uy = 0;
  } else {
    ux /= ul;
    uy /= ul;
  }
  const proj = (x: number, y: number) => (x - midX) * ux + (y - midY) * uy;
  const tiles = [...depth.keys()].map((k) => k.split(',').map(Number) as [number, number]);
  tiles.sort((a, b) => proj(b[0], b[1]) - proj(a[0], a[1])); // 먼 쪽(공업)부터
  const nI = Math.round(tiles.length * SHARE_I);
  const iCut = tiles[Math.max(0, nI - 1)] ? proj(...tiles[Math.max(0, nI - 1)]) : Infinity;
  const area = tiles.length;

  /* ---------- 3. 시설 개수 ---------- */
  const residents = area * (1 - SHARE_I - SHARE_C) * CAP_PER_TILE.r;
  const jobs = area * (SHARE_C * CAP_PER_TILE.c + SHARE_I * CAP_PER_TILE.i);
  const total = residents + jobs;
  const buildingsEst = area / 2.2;
  // 실제로 지구가 깔리는 넓이로 잡는다(물·절벽으로 못 쓰는 땅까지 세면 시설이 남는다).
  const regionArea = Math.min(regionChunks.size * CHUNK_SIZE * CHUNK_SIZE, area * 1.6);
  const reach = (range: number) => Math.ceil(regionArea / (range * range));
  const need = (value: number, per: number, range: number) =>
    Math.max(1, Math.ceil(value / per), reach(range));

  /* ---------- 4. 시설 자리 ---------- */
  const reserved = new Set<string>();
  const facilityAt = new Map<string, AutoFacility>();
  const fits = (tx: number, ty: number, kind: number): boolean => {
    const span = FACILITY_SPECS[kind].span;
    const h = world.sampleHeight(tx, ty);
    for (let dy = 0; dy < span; dy++)
      for (let dx = 0; dx < span; dx++) {
        const x = tx + dx,
          y = ty + dy;
        const k = key(x, y);
        if (!inRegion(x, y) || !land(x, y) || isRoad(x, y) || reserved.has(k)) return false;
        if (world.getBuild(x, y) !== Build.None || world.getBld(x, y) !== BLD_NONE) return false;
        if (world.sampleHeight(x, y) !== h) return false;
      }
    if (FACILITY_SPECS[kind].needsRoad) {
      let touch = false;
      for (const [x, y] of edgeNeighbors(tx, ty, span)) if (isRoad(x, y)) touch = true;
      if (!touch) return false;
    }
    return true;
  };
  const touchesWaterTile = (tx: number, ty: number, span: number) => {
    for (const [x, y] of edgeNeighbors(tx, ty, span)) if (isWater(world.getTile(x, y))) return true;
    return false;
  };
  const sewerOutlets: [number, number][] = [];
  /** 목표 지점에서 가까운 자리부터 본다. extra 가 false 면 건너뛴다. */
  const place = (
    kind: number,
    tx: number,
    ty: number,
    extra?: (x: number, y: number) => boolean,
  ): AutoFacility | null => {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    const span = FACILITY_SPECS[kind].span;
    for (const [x, y] of tiles) {
      const d = Math.abs(x - tx) + Math.abs(y - ty);
      if (d >= bestD) continue;
      if (!fits(x, y, kind)) continue;
      if (extra && !extra(x, y)) continue;
      best = [x, y];
      bestD = d;
    }
    if (!best) return null;
    const f: AutoFacility = { tx: best[0], ty: best[1], kind };
    if (kind === FAC_TREATMENT && !touchesWaterTile(best[0], best[1], span)) {
      const outlet = [...edgeNeighbors(best[0], best[1], span)].find(
        ([x, y]) =>
          inRegion(x, y) &&
          land(x, y) &&
          !isRoad(x, y) &&
          !reserved.has(key(x, y)) &&
          world.getBuild(x, y) === Build.None,
      );
      if (!outlet) return null;
      f.outlet = outlet;
      reserved.add(key(outlet[0], outlet[1]));
    }
    for (let dy = 0; dy < span; dy++)
      for (let dx = 0; dx < span; dx++) {
        reserved.add(key(best[0] + dx, best[1] + dy));
        facilityAt.set(key(best[0] + dx, best[1] + dy), f);
      }
    plan.facilities.push(f);
    return f;
  };
  /** 영역을 n 칸 격자로 나눈 칸 가운데들(구역 안 땅으로 끌어당긴 값). */
  const spread = (n: number, band?: (p: number) => boolean): [number, number][] => {
    const pool = band ? tiles.filter(([x, y]) => band(proj(x, y))) : tiles;
    if (pool.length === 0 || n <= 0) return [];
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const [x, y] of pool) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    const w = maxX - minX + 1,
      h = maxY - minY + 1;
    const cols = Math.max(1, Math.round(Math.sqrt((n * w) / h)));
    const rows = Math.max(1, Math.ceil(n / cols));
    const out: [number, number][] = [];
    for (let r = 0; r < rows && out.length < n; r++)
      for (let c = 0; c < cols && out.length < n; c++)
        out.push([minX + ((c + 0.5) * w) / cols, minY + ((r + 0.5) * h) / rows]);
    return out.map(([x, y]) => [Math.round(x), Math.round(y)]);
  };
  const industrial = (p: number) => p >= iCut;
  const civil = (p: number) => p < iCut;
  const placeMany = (kind: number, n: number, band?: (p: number) => boolean) => {
    if (n <= 0 || FACILITY_SPECS[kind].unlockLevel > sim.cityLevel) return 0;
    let placed = 0;
    for (const [x, y] of spread(n, band)) if (place(kind, x, y)) placed++;
    return placed;
  };

  // 오염 시설: 공업 쪽.
  const facPower: number[] = [];
  placeMany(FAC_INCINERATOR, need(total, 10_000, 64), industrial);
  placeMany(FAC_CREMATORIUM, Math.ceil((residents * 0.6) / 6_000), industrial);
  placeMany(FAC_CEMETERY, Math.ceil((residents * 0.4) / 5_000), industrial);

  // 하수처리장(공업 쪽, 물가 우선).
  const sewerNeed = total * UTILITY_MARGIN;
  const treatments = Math.ceil(sewerNeed / WATER_SPECS[FAC_TREATMENT].capacity);
  for (const [x, y] of spread(treatments, industrial)) {
    const f =
      place(FAC_TREATMENT, x, y, (fx, fy) => touchesWaterTile(fx, fy, 3)) ??
      place(FAC_TREATMENT, x, y);
    if (f) sewerOutlets.push(f.outlet ?? [f.tx + 1, f.ty + 1]);
  }
  // 처리장 자리가 모자라면(언덕) 정화조로 채운다. 정화조는 물가도 전기도 필요 없다.
  const treatCap = WATER_SPECS[FAC_TREATMENT].capacity;
  const sewerShort = sewerNeed - sewerOutlets.length * treatCap;
  if (sewerShort > 0)
    placeMany(FAC_SEPTIC, Math.ceil(sewerShort / WATER_SPECS[FAC_SEPTIC].capacity), industrial);
  if (!plan.facilities.some((f) => WATER_SPECS[f.kind]?.pipe === PIPE_SEWER)) {
    plan.reason = '하수 시설을 놓을 평평한 자리가 없습니다';
    return plan;
  }

  // 상수: 방류구에서 먼 물가는 하천 취수장, 나머지는 지하수 펌프(주거 쪽).
  let waterLeft = total * UTILITY_MARGIN;
  const farFromOutlets = (x: number, y: number) =>
    sewerOutlets.every(([ox, oy]) => Math.hypot(ox - x, oy - y) > DISCHARGE_RADIUS + 2);
  const riverCap = WATER_SPECS[FAC_RIVER_PUMP].capacity;
  for (const [x, y] of spread(Math.ceil(waterLeft / riverCap), civil)) {
    if (waterLeft <= 0) break;
    if (
      place(FAC_RIVER_PUMP, x, y, (fx, fy) => touchesWaterTile(fx, fy, 2) && farFromOutlets(fx, fy))
    )
      waterLeft -= riverCap;
  }
  const wellCap = WATER_SPECS[FAC_GROUNDWATER].capacity;
  if (waterLeft > 0) placeMany(FAC_GROUNDWATER, Math.ceil(waterLeft / wellCap), civil);

  // 서비스: 구역 전체에 고르게.
  placeMany(FAC_FIRE, need(buildingsEst * 1.2, FACILITY_SPECS[FAC_FIRE].capacity, 40));
  placeMany(FAC_POLICE, need(residents * 1.15, FACILITY_SPECS[FAC_POLICE].capacity, 34));
  placeMany(FAC_HOSPITAL, need(residents, FACILITY_SPECS[FAC_HOSPITAL].capacity, 55));
  placeMany(FAC_SCHOOL, need(residents, FACILITY_SPECS[FAC_SCHOOL].capacity, 30), civil);
  placeMany(FAC_PARK, Math.max(1, Math.ceil(residents / 3_000)), civil);

  // 전력: 지금까지 놓은 시설 + 건물 수요의 여유분. 가스 발전(공업 쪽).
  for (const f of plan.facilities) facPower.push(facilityPowerDemand(f.kind));
  const powerNeed = (total + facPower.reduce((a, b) => a + b, 0)) * UTILITY_MARGIN;
  const gasCap = POWER_SPECS[FAC_GAS].capacity;
  const gas = placeMany(FAC_GAS, Math.ceil(powerNeed / gasCap), industrial);
  // 3×3 평지가 모자라면(언덕) 2×2 풍력으로 나머지를 채운다.
  const powerShort = powerNeed - gas * gasCap;
  if (powerShort > 0) placeMany(FAC_WIND, Math.ceil(powerShort / POWER_SPECS[FAC_WIND].capacity));
  if (!plan.facilities.some((f) => POWER_SPECS[f.kind])) {
    plan.reason = '발전소를 놓을 평평한 자리가 없습니다';
    return plan;
  }

  /* ---------- 5. 지구 ---------- */
  const polluters = plan.facilities.filter((f) => FACILITY_EMISSIONS[f.kind]);
  const nearPolluter = (x: number, y: number) =>
    polluters.some((f) => {
      const span = FACILITY_SPECS[f.kind].span;
      const cx = f.tx + span / 2,
        cy = f.ty + span / 2;
      return Math.hypot(x - cx, y - cy) <= FACILITY_EMISSIONS[f.kind].radius + span / 2 + 1;
    });
  const zoneTiles = tiles.filter(([x, y]) => !reserved.has(key(x, y)));
  const cTarget = Math.round(zoneTiles.length * SHARE_C);
  const iTarget = Math.round(zoneTiles.length * SHARE_I);
  const bufTarget = Math.round(zoneTiles.length * BUFFER_C);
  // 오염 시설 둘레는 무조건 공업. 그 칸도 공업 몫에 넣고, 남은 몫을 먼 쪽부터 채운다.
  const forced = zoneTiles.map(([x, y]) => nearPolluter(x, y));
  let iCount = forced.filter(Boolean).length;
  let cCount = 0;
  let bufLeft = bufTarget;
  zoneTiles.forEach(([x, y], n) => {
    let z: number;
    if (forced[n]) z = Build.ZoneI;
    else if (iCount < iTarget) {
      z = Build.ZoneI;
      iCount++;
    } else if (bufLeft > 0) {
      z = Build.ZoneC;
      bufLeft--;
    } else z = Build.ZoneR;
    if (z === Build.ZoneC) cCount++;
    plan.zones.push([x, y, z]);
  });
  // 나머지 상업: 주거 쪽 큰길(격자 세 줄마다)에 맞닿은 칸.
  const mainLine = (v: number) =>
    ((((v - GRID_PHASE) / GRID) % 3) + 3) % 3 === 0 &&
    (((v - GRID_PHASE) % GRID) + GRID) % GRID === 0;
  for (const z of plan.zones) {
    if (cCount >= cTarget) break;
    if (z[2] !== Build.ZoneR) continue;
    const [x, y] = z;
    if (depth.get(key(x, y)) !== 1) continue;
    let onMain = false;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx,
        ny = y + dy;
      if (!isRoad(nx, ny)) continue;
      if ((dy !== 0 && mainLine(ny)) || (dx !== 0 && mainLine(nx))) onMain = true;
    }
    if (!onMain) continue;
    z[2] = Build.ZoneC;
    cCount++;
  }

  /* ---------- 6. 비용 ---------- */
  plan.tileCost =
    plan.roads.length * COST_ROAD +
    plan.zones.length * COST_ZONE +
    util.length * (PIPE_COST * 2 + WIRE_COST);
  plan.facilityCost = plan.facilities.reduce((s, f) => s + FACILITY_SPECS[f.kind].cost, 0);
  plan.cost = plan.tileCost + plan.facilityCost;
  plan.ok = true;
  return plan;
}

/* ================================================================== *
 * 실행
 * ================================================================== */

export interface AutoBuildResult {
  ok: boolean;
  message: string;
  /** 다시 그려야 하는 범위(타일). */
  bounds?: { x0: number; y0: number; x1: number; y1: number };
}

export function applyAutoBuild(
  world: World,
  sim: AutoBuildSim,
  plan: AutoBuildPlan,
): AutoBuildResult {
  if (!plan.ok) return { ok: false, message: plan.reason || '지을 수 없습니다' };
  if (sim.money < plan.cost) return { ok: false, message: '돈이 모자랍니다' };
  if (!sim.spend(plan.tileCost)) return { ok: false, message: '돈이 모자랍니다' };

  // 도로 → 연결
  for (const [x, y] of plan.roads) world.setBuild(x, y, Build.Road);
  let linked = 0;
  for (const [ax, ay, bx, by] of plan.links) if (world.connectRoads(ax, ay, bx, by)) linked++;

  // 상하수관·전선: 도로를 따라, 이어진 도로끼리 관도 잇는다.
  const util = new Set(plan.utilityTiles.map(([x, y]) => key(x, y)));
  for (const [x, y] of plan.utilityTiles) {
    world.setPipe(x, y, world.getPipe(x, y) | PIPE_WATER | PIPE_SEWER);
    world.setWire(x, y, true);
  }
  for (const [x, y] of plan.utilityTiles)
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ] as const) {
      const nx = x + dx,
        ny = y + dy;
      if (!util.has(key(nx, ny)) || !world.roadsConnected(x, y, nx, ny)) continue;
      world.connectPipes(x, y, nx, ny, PIPE_WATER);
      world.connectPipes(x, y, nx, ny, PIPE_SEWER);
    }

  // 시설(공사 시작 · 비용은 construction.start 가 낸다)
  let started = 0,
    failed = 0;
  const failures: string[] = [];
  for (const f of plan.facilities) {
    if (f.outlet) world.setTile(f.outlet[0], f.outlet[1], Terrain.WaterShallow);
    const msg = sim.construction.start(f.tx, f.ty, f.kind, sim.cityLevel);
    if (msg.includes('착공')) started++;
    else {
      failed++;
      failures.push(`${FACILITY_SPECS[f.kind].name}: ${msg}`);
    }
  }

  // 지구(시설 자리는 construction 이 Civic 으로 잡아 두었다)
  let zoned = 0;
  for (const [x, y, z] of plan.zones) {
    if (world.getBuild(x, y) !== Build.None) continue;
    world.setBuild(x, y, z);
    zoned++;
  }

  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const c of plan.chunks) {
    if (c.problem) continue;
    x0 = Math.min(x0, c.cx * CHUNK_SIZE);
    y0 = Math.min(y0, c.cy * CHUNK_SIZE);
    x1 = Math.max(x1, (c.cx + 1) * CHUNK_SIZE - 1);
    y1 = Math.max(y1, (c.cy + 1) * CHUNK_SIZE - 1);
  }
  const parts = [`도로 ${plan.roads.length}칸`, `지구 ${zoned}칸`, `시설 ${started}곳 착공`];
  if (failed) parts.push(`시설 ${failed}곳은 못 지음(${failures[0]})`);
  void linked;
  return { ok: true, message: `자동 건설 · ${parts.join(' · ')}`, bounds: { x0, y0, x1, y1 } };
}
