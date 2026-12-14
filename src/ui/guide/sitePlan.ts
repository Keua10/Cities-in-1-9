import { FACILITY_SPECS, touchesRoadTiles, touchesWater } from '../../sim/facilities';
import { WATER_SPECS } from '../../sim/config/water';
import type { World } from '../../world/world';
import type { Point } from '../placement';
import type { ToolId, Tools } from '../tools';

/**
 * 튜토리얼이 "어디에 지을지"를 고른다.
 *
 * 모든 판정은 Tools.probe(미리보기·확정과 같은 계산)로 한다. 그래서 가이드가 밝혀 준
 * 자리는 실제로 지어진다. 못 찾으면 null 을 돌려주고, 튜토리얼은 말로만 안내한다.
 */

export interface TileRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 첫 동네: 가로 도로 한 줄, 위쪽에 주거·상업, 아래쪽 끝에 공업. */
export interface Site {
  x: number;
  y: number;
  len: number;
}

export const SITE_LEN = 12;
const ZONE_DEPTH = 3;

export function siteRoad(s: Site): [Point, Point] {
  return [
    { tx: s.x, ty: s.y },
    { tx: s.x + s.len - 1, ty: s.y },
  ];
}

/** 주거: 도로 위쪽 왼쪽 절반. */
export function siteR(s: Site): TileRect {
  const half = Math.floor(s.len / 2);
  return { x0: s.x, y0: s.y - ZONE_DEPTH, x1: s.x + half - 1, y1: s.y - 1 };
}
/** 상업: 도로 위쪽 오른쪽 절반. */
export function siteC(s: Site): TileRect {
  const half = Math.floor(s.len / 2);
  return { x0: s.x + half, y0: s.y - ZONE_DEPTH, x1: s.x + s.len - 1, y1: s.y - 1 };
}
/** 공업: 도로 아래쪽 오른쪽 끝(주거와 대각으로 떨어뜨린다). */
export function siteI(s: Site): TileRect {
  return { x0: s.x + s.len - 4, y0: s.y + 1, x1: s.x + s.len - 1, y1: s.y + ZONE_DEPTH };
}

function ok(tools: Tools, tool: ToolId, kind: number, a: Point, b: Point, fresh = false): boolean {
  const p = tools.probe(tool, kind, a, b);
  if (!p || p.blockedCount > 0) return false;
  return !fresh || p.skipCount === 0;
}

const rectA = (r: TileRect): Point => ({ tx: r.x0, ty: r.y0 });
const rectB = (r: TileRect): Point => ({ tx: r.x1, ty: r.y1 });

/** 시작점 둘레를 나선으로 돌며 첫 동네 자리를 찾는다. */
export function findSite(tools: Tools, start: Point, radius = 24): Site | null {
  for (const p of spiral(start, radius)) {
    const s: Site = { x: p.tx - Math.floor(SITE_LEN / 2), y: p.ty, len: SITE_LEN };
    const [a, b] = siteRoad(s);
    if (!ok(tools, 'road', 0, a, b, true)) continue;
    if (!ok(tools, 'zoneR', 0, rectA(siteR(s)), rectB(siteR(s)), true)) continue;
    if (!ok(tools, 'zoneC', 0, rectA(siteC(s)), rectB(siteC(s)), true)) continue;
    if (!ok(tools, 'zoneI', 0, rectA(siteI(s)), rectB(siteI(s)), true)) continue;
    return s;
  }
  return null;
}

/** 도로에 닿는 시설 자리. 물이 필요한 시설은 물가에. */
export function findFacility(
  tools: Tools,
  world: World,
  kind: number,
  near: Point,
  radius = 12,
): Point | null {
  const span = FACILITY_SPECS[kind].span;
  const needsWater = !!WATER_SPECS[kind]?.needsWater;
  for (const p of spiral(near, radius)) {
    if (!touchesRoadTiles(world, p.tx, p.ty, span)) continue;
    if (needsWater && !touchesWater(world, p.tx, p.ty, span)) continue;
    if (!ok(tools, 'facility', kind, p, p)) continue;
    return p;
  }
  return null;
}

export function* spiral(c: Point, radius: number): Generator<Point> {
  yield c;
  for (let r = 1; r <= radius; r++) {
    for (let i = -r; i <= r; i++) {
      yield { tx: c.tx + i, ty: c.ty - r };
      yield { tx: c.tx + i, ty: c.ty + r };
    }
    for (let i = -r + 1; i <= r - 1; i++) {
      yield { tx: c.tx - r, ty: c.ty + i };
      yield { tx: c.tx + r, ty: c.ty + i };
    }
  }
}

export function lineOk(tools: Tools, tool: ToolId, a: Point, b: Point): boolean {
  return ok(tools, tool, 0, a, b);
}

export function planCost(tools: Tools, tool: ToolId, kind: number, a: Point, b: Point): number {
  return tools.probe(tool, kind, a, b)?.cost ?? 0;
}
