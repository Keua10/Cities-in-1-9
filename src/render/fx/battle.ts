import { Graphics } from 'pixi.js';
import { CHUNK_SIZE, TILE_HH, TILE_HW } from '../../core/constants';
import { parseChunkKey, tileToWorldX, tileToWorldY } from '../../core/iso';
import { reducedMotion } from '../../core/motion';
import { unitPosition, type BattleEvent, type Unit } from '../../sim/military/army';
import type { ArmySystem } from '../../sim/military/armySystem';
import type { UnitType } from '../../sim/config/military';
import type { World } from '../../world/world';

/**
 * 도시 화면의 전쟁 (2026-12-15).
 *
 * 대륙 지도에서만 보이던 전쟁을 도시 화면(월드 좌표)에도 그린다.
 *  - 부대: 내 부대와 보이는 적 부대를 병종 모양(보병 분대·전차·포·대공 차량·전투기·폭격기·군함)으로.
 *    움직이면 행군하고, 싸우면 총구 불꽃과 예광탄이 상대 쪽으로 날아간다. 포병은 포탄이 포물선으로
 *    떨어져 터진다. 비행기는 부대 위를 선회하고 땅에 그림자가 진다.
 *  - 폭격·미사일에 맞은 청크: 여러 곳이 차례로 터지고(미사일은 한 번 크게), 그 자리에 한동안
 *    불과 연기가 남는다. 요격되면 하늘에서 터진다.
 *  - 점령: 적에게 빼앗긴 내 청크는 붉게 물들고 적 깃발, 내가 점령한 청크는 파란 깃발.
 *
 * Graphics 한 장을 매 프레임 다시 그린다. 화면 밖·너무 멀리 본 화면은 그리지 않는다.
 * 같은 점이 연달아 오는 도형은 만들지 않는다(태블릿 GPU 부채꼴 버그, dedupePath.ts 참고).
 */

const MINE = 0x2f6fd0;
const ENEMY = 0xc8402f;
const INK = 0x14181c;
const SKIN = 0xe7c39a;
const FLASH = 0xffe08a;
const FIRE = 0xff7a2a;

/** 이보다 멀리 보면 아무것도 그리지 않는다. */
const MIN_ZOOM = 0.12;
/** 이보다 멀리 보면 병사 대신 진영 색 덩어리로. */
const DETAIL_ZOOM = 0.35;
/** 한 화면에 그리는 부대 최대 수. */
const MAX_UNITS = 48;
/** 폭발 하나의 길이(ms). */
const BOOM_MS = 1400;
/** 맞은 자리에 불·연기가 남는 시간(ms). */
const FIRE_MS = 90_000;

interface Boom {
  x: number;
  y: number;
  at: number;
  size: number;
  /** 하늘에서 터짐(요격). */
  sky?: boolean;
}

interface Blaze {
  x: number;
  y: number;
  at: number;
  size: number;
}

interface Placed {
  u: Unit;
  mine: boolean;
  /** 땅 위 월드 좌표. */
  x: number;
  y: number;
  moving: boolean;
}

type Range = { cx0: number; cy0: number; cx1: number; cy1: number };

/** 0~1 결정적 난수(같은 부대는 늘 같은 대형). */
function hash01(s: string, i: number): number {
  let h = 2166136261 ^ i;
  for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export class BattleLayer {
  readonly graphics = new Graphics();
  private booms: Boom[] = [];
  private blazes: Blaze[] = [];
  /** 이번 프레임 전에 예약된 폭발(폭격은 차례로 떨어진다). */
  private queued: Boom[] = [];
  /** 부대가 화면에 그려진 자리(청크 좌표). 스냅숏 사이를 부드럽게 잇는다. */
  private shown = new Map<string, { x: number; y: number }>();
  private lastAt = 0;

  constructor() {
    this.graphics.eventMode = 'none';
  }

  /** 전투 사건을 받는다(main 의 army.onEvent). */
  event(world: World, e: BattleEvent, now: number): void {
    if (e.type !== 'struck' && e.type !== 'strike') return;
    // 내가 쏜 것(strike)은 상대 땅에서 터진다. 내 화면에 그 땅이 보이면 똑같이 그린다.
    const { cx, cy } = parseChunkKey(e.key);
    const at = (tx: number, ty: number) => ({
      x: tileToWorldX(tx, ty),
      y: tileToWorldY(tx, ty, world.sampleHeight(tx, ty)),
    });
    const base = cx * CHUNK_SIZE,
      baseY = cy * CHUNK_SIZE;
    const intercepted = e.type === 'struck' && e.intercepted;
    if (intercepted) {
      const p = at(base + CHUNK_SIZE / 2, baseY + CHUNK_SIZE / 2);
      for (let i = 0; i < 3; i++)
        this.queued.push({
          x: p.x + (i - 1) * TILE_HW * 3,
          y: p.y - TILE_HH * (22 + i * 3),
          at: now + i * 220,
          size: 0.7,
          sky: true,
        });
      return;
    }
    const missile = e.kind === 'missile';
    const n = missile ? 1 : 7;
    for (let i = 0; i < n; i++) {
      const seed = `${e.key}:${Math.floor(now)}`;
      const tx = base + (missile ? CHUNK_SIZE / 2 : 4 + hash01(seed, i * 2) * (CHUNK_SIZE - 8));
      const ty =
        baseY + (missile ? CHUNK_SIZE / 2 : 4 + hash01(seed, i * 2 + 1) * (CHUNK_SIZE - 8));
      const p = at(Math.floor(tx), Math.floor(ty));
      const size = missile ? 3.2 : 1.2;
      this.queued.push({ ...p, at: now + i * 260, size });
      this.blazes.push({ ...p, at: now + i * 260, size: missile ? 2.4 : 1 });
    }
    if (this.blazes.length > 60) this.blazes.splice(0, this.blazes.length - 60);
  }

  draw(world: World, range: Range, zoom: number, army: ArmySystem, now: number): void {
    const g = this.graphics;
    g.clear();
    const dt = Math.min(0.2, (now - (this.lastAt || now)) / 1000);
    this.lastAt = now;
    // 예약된 폭발을 시간에 맞춰 꺼낸다.
    for (let i = this.queued.length - 1; i >= 0; i--)
      if (this.queued[i].at <= now) this.booms.push(...this.queued.splice(i, 1));
    this.booms = this.booms.filter((b) => now - b.at < BOOM_MS);
    this.blazes = this.blazes.filter((b) => now - b.at < FIRE_MS);
    if (zoom < MIN_ZOOM) {
      g.visible = false;
      return;
    }
    g.visible = true;
    const still = reducedMotion();
    const inView = (cx: number, cy: number) =>
      cx >= range.cx0 - 1 && cx <= range.cx1 + 1 && cy >= range.cy0 - 1 && cy <= range.cy1 + 1;
    const ground = (tx: number, ty: number) => ({
      x: tileToWorldX(tx, ty),
      y: tileToWorldY(tx, ty, world.sampleHeight(Math.floor(tx), Math.floor(ty))),
    });

    /* ---------- 점령지 ---------- */
    const war = army.war;
    if (war)
      for (const [key, owner] of war.occupied) {
        const { cx, cy } = parseChunkKey(key);
        if (!inView(cx, cy)) continue;
        const mine = owner === army.uid;
        const color = mine ? MINE : ENEMY;
        const x0 = cx * CHUNK_SIZE,
          y0 = cy * CHUNK_SIZE,
          s = CHUNK_SIZE;
        const a = ground(x0, y0),
          b = ground(x0 + s, y0),
          c = ground(x0 + s, y0 + s),
          d = ground(x0, y0 + s);
        g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).fill({ color, alpha: mine ? 0.07 : 0.14 });
        g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).stroke({ color, width: 3, alpha: 0.55 });
        const m = ground(x0 + s / 2, y0 + s / 2);
        flag(g, m.x, m.y, color, still ? 0 : now, 2.2 / Math.max(0.5, zoom));
      }

    /* ---------- 부대 모으기 ---------- */
    const placed: Placed[] = [];
    const place = (u: Unit, mine: boolean) => {
      const target = unitPosition(u);
      const id = `${mine ? 'm' : 'e'}${u.id}`;
      let cur = this.shown.get(id);
      if (!cur || Math.hypot(cur.x - target.x, cur.y - target.y) > 3) {
        cur = { ...target };
        this.shown.set(id, cur);
      } else {
        const k = Math.min(1, dt * 4);
        cur.x += (target.x - cur.x) * k;
        cur.y += (target.y - cur.y) * k;
      }
      if (!inView(Math.floor(cur.x), Math.floor(cur.y))) return;
      if (placed.length >= MAX_UNITS) return;
      // 같은 청크에 둘 다 있으면 내 쪽은 조금 왼쪽 위, 적은 오른쪽 아래로 벌린다.
      const spread = hash01(u.id, 7) * 0.5 - 0.25;
      const side = mine ? -0.16 : 0.16;
      const tx = (cur.x + side + spread * 0.4) * CHUNK_SIZE;
      const ty = (cur.y + side - spread * 0.4) * CHUNK_SIZE;
      const p = ground(tx, ty);
      placed.push({
        u,
        mine,
        x: p.x,
        y: p.y,
        moving: u.state === 'moving' || u.state === 'retreating',
      });
    };
    for (const u of army.army.units) if (u.state !== 'training' && !u.airlift) place(u, true);
    if (war) {
      const visible = army.enemyVisible();
      for (const e of war.enemy.units)
        if (e.state !== 'training' && !e.airlift && visible(e)) place(e, false);
    }
    if (this.shown.size > 400) this.shown.clear();

    /* ---------- 전투: 상대를 정한다 ---------- */
    const foe = (p: Placed): Placed | null => {
      let best: Placed | null = null;
      let bestD = Infinity;
      for (const q of placed) {
        if (q.mine === p.mine) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < bestD) {
          bestD = d;
          best = q;
        }
      }
      // 한 청크(약 2,000px) 안팎이면 서로 싸우는 것으로 본다.
      return best && bestD < CHUNK_SIZE * TILE_HW * 1.6 ? best : null;
    };

    const detail = zoom >= DETAIL_ZOOM;
    // 청크 하나가 2,000px 넘게 크다. 멀리 볼수록 조금 크게 그려 알아볼 수 있게.
    const scale = 1.7 / Math.max(0.5, Math.min(1.4, zoom));
    // 앞뒤 순서: 화면 위(멀리)부터.
    placed.sort((a, b) => a.y - b.y);
    for (const p of placed) {
      const color = p.mine ? MINE : ENEMY;
      const target = p.u.state === 'fighting' ? foe(p) : null;
      if (!detail) {
        g.circle(p.x, p.y, 70).fill({ color, alpha: 0.55 });
        g.circle(p.x, p.y, 70).stroke({ color: INK, width: 6, alpha: 0.6 });
        continue;
      }
      drawUnit(g, p, color, target, scale, still ? 0 : now, (b) => this.booms.push(b));
    }

    /* ---------- 폭발·불 ---------- */
    for (const b of this.blazes) drawBlaze(g, b, still ? b.at + 4000 : now);
    for (const b of this.booms) drawBoom(g, b, now);
  }
}

/* ================================================================== *
 * 그리기 조각
 * ================================================================== */

/** 깃대와 펄럭이는 깃발. */
function flag(g: Graphics, x: number, y: number, color: number, now: number, s: number): void {
  const h = 46 * s;
  g.rect(x - 1.5 * s, y - h, 3 * s, h).fill(INK);
  const wave = now ? Math.sin(now / 220) * 4 * s : 0;
  const top = y - h;
  g.poly([x + 1.5 * s, top, x + 30 * s, top + 6 * s + wave, x + 1.5 * s, top + 16 * s]).fill(color);
  g.poly([x + 1.5 * s, top, x + 30 * s, top + 6 * s + wave, x + 1.5 * s, top + 16 * s]).stroke({
    color: INK,
    width: 1.5 * s,
  });
}

function drawUnit(
  g: Graphics,
  p: Placed,
  color: number,
  target: Placed | null,
  s: number,
  now: number,
  boom: (b: Boom) => void,
): void {
  const type: UnitType = p.u.type;
  const id = p.u.id;
  const men = Math.max(1, p.u.men);
  // 싸울 때 상대 쪽 방향(화면). 없으면 오른쪽 아래.
  const dirX = target ? Math.sign(target.x - p.x) || 1 : 1;
  const firing = (i: number) => !!target && now > 0 && Math.sin(now / 90 + i * 1.7) > 0.86;

  if (type === 'fighter' || type === 'bomber') {
    const n = type === 'bomber' ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const a = (now / 2600 + i / n) * Math.PI * 2 + hash01(id, i) * 6;
      const r = 150 + 40 * i;
      const x = p.x + Math.cos(a) * r;
      const y = p.y + Math.sin(a) * r * 0.5;
      const alt = type === 'bomber' ? 300 : 240;
      g.ellipse(x, y, 34 * s, 10 * s).fill({ color: INK, alpha: 0.18 });
      plane(g, x, y - alt, a + Math.PI / 2, color, (type === 'bomber' ? 1.5 : 1) * s);
      if (type === 'fighter' && target && Math.sin(now / 70 + i) > 0.7) {
        g.moveTo(x, y - alt)
          .lineTo(target.x, target.y - 60)
          .stroke({ color: FLASH, width: 2, alpha: 0.7 });
      }
    }
    return;
  }

  if (type === 'ship') {
    hull(g, p.x, p.y, color, 1.4 * s, dirX);
    if (target && firing(0)) {
      g.circle(p.x + dirX * 50 * s, p.y - 34 * s, 9 * s).fill({ color: FLASH, alpha: 0.9 });
      if (Math.random() < 0.04)
        boom({
          x: target.x + (Math.random() - 0.5) * 200,
          y: target.y + (Math.random() - 0.5) * 100,
          at: now,
          size: 0.9,
        });
    }
    return;
  }

  if (type === 'missile') return;

  if (type === 'armor' || type === 'artillery' || type === 'aa') {
    const n = Math.max(2, Math.min(4, Math.round(men / 150)));
    for (let i = 0; i < n; i++) {
      const ox = (i - (n - 1) / 2) * 70 * s + hash01(id, i) * 20;
      const oy = (hash01(id, i + 9) - 0.5) * 60 * s;
      const bob = p.moving && now ? Math.sin(now / 120 + i) * 1.5 : 0;
      const x = p.x + ox,
        y = p.y + oy + bob;
      if (type === 'armor') tank(g, x, y, color, s, dirX);
      else if (type === 'artillery') gun(g, x, y, color, s, dirX);
      else truck(g, x, y, color, s);
      if (firing(i)) {
        const mx = x + dirX * (type === 'armor' ? 34 : 30) * s;
        const my = y - (type === 'armor' ? 16 : type === 'aa' ? 46 : 30) * s;
        g.circle(mx, my, 8 * s).fill({ color: FLASH, alpha: 0.95 });
        g.circle(mx, my, 14 * s).fill({ color: FIRE, alpha: 0.35 });
        if (target && type !== 'aa' && Math.random() < 0.08)
          boom({
            x: target.x + (Math.random() - 0.5) * 260,
            y: target.y + (Math.random() - 0.5) * 130,
            at: now,
            size: type === 'artillery' ? 1 : 0.6,
          });
      }
      // 포탄 포물선(포병).
      if (type === 'artillery' && target && now) {
        const k = (((now / 1600 + hash01(id, i)) % 1) + 1) % 1;
        const sx = x + dirX * 30 * s,
          sy = y - 30 * s;
        const hx = sx + (target.x - sx) * k;
        const hy = sy + (target.y - sy) * k - Math.sin(k * Math.PI) * 420;
        g.circle(hx, hy, 4 * s).fill(INK);
      }
    }
    return;
  }

  // 보병·공병: 분대(병력 100명당 1명, 4~10명).
  const n = Math.max(4, Math.min(10, Math.round(men / 100)));
  const cols = Math.ceil(Math.sqrt(n * 2));
  for (let i = 0; i < n; i++) {
    const c = i % cols,
      r = Math.floor(i / cols);
    const ox = (c - (cols - 1) / 2) * 26 * s + (hash01(id, i) - 0.5) * 10 * s;
    const oy = (r - 1) * 18 * s + (hash01(id, i + 31) - 0.5) * 8 * s;
    const step = p.moving && now ? Math.sin(now / 110 + i * 1.3) : 0;
    const x = p.x + ox,
      y = p.y + oy;
    soldier(g, x, y, color, s, dirX, step, type === 'engineer');
    if (firing(i)) {
      const mx = x + dirX * 10 * s,
        my = y - 15 * s;
      g.circle(mx, my, 4 * s).fill({ color: FLASH, alpha: 0.95 });
      if (target) {
        // 예광탄: 총구에서 상대 쪽으로 짧은 선.
        const tx = target.x + (hash01(id, i + 50) - 0.5) * 120;
        const ty = target.y - 12 * s + (hash01(id, i + 70) - 0.5) * 60;
        const k = (((now / 260 + i * 0.37) % 1) + 1) % 1;
        const ax = mx + (tx - mx) * k,
          ay = my + (ty - my) * k;
        const bx = mx + (tx - mx) * Math.min(1, k + 0.08),
          by = my + (ty - my) * Math.min(1, k + 0.08);
        if (Math.hypot(bx - ax, by - ay) > 1)
          g.moveTo(ax, ay)
            .lineTo(bx, by)
            .stroke({ color: FLASH, width: 2.2 * s, alpha: 0.9 });
      }
    }
  }
  // 흙먼지(싸우는 중).
  if (target && now)
    for (let i = 0; i < 3; i++) {
      const k = (((now / 1800 + i / 3) % 1) + 1) % 1;
      g.circle(p.x + (i - 1) * 40 * s, p.y + 6 - k * 30, (10 + k * 20) * s).fill({
        color: 0x9a8f7a,
        alpha: 0.25 * (1 - k),
      });
    }
}

function soldier(
  g: Graphics,
  x: number,
  y: number,
  color: number,
  s: number,
  dir: number,
  step: number,
  engineer: boolean,
): void {
  g.ellipse(x, y + 1, 6 * s, 2.5 * s).fill({ color: INK, alpha: 0.25 });
  // 다리(걸음)
  g.rect(x - 3 * s + step * 1.5 * s, y - 7 * s, 2.2 * s, 7 * s).fill(INK);
  g.rect(x + 1 * s - step * 1.5 * s, y - 7 * s, 2.2 * s, 7 * s).fill(INK);
  // 몸통
  g.rect(x - 3.5 * s, y - 16 * s, 7 * s, 9.5 * s).fill(color);
  // 머리·철모
  g.circle(x, y - 19 * s, 3 * s).fill(SKIN);
  g.ellipse(x, y - 21 * s, 4 * s, 2.2 * s).fill(engineer ? 0xe0b030 : 0x3d4a3a);
  // 총(또는 삽)
  g.rect(dir > 0 ? x + 1 * s : x - 10 * s, y - 15 * s, 9 * s, 1.6 * s).fill(INK);
}

function tank(g: Graphics, x: number, y: number, color: number, s: number, dir: number): void {
  g.ellipse(x, y + 2 * s, 34 * s, 10 * s).fill({ color: INK, alpha: 0.25 });
  // 궤도
  g.roundRect(x - 30 * s, y - 8 * s, 60 * s, 10 * s, 4 * s).fill(0x2b2f2a);
  // 차체
  g.roundRect(x - 26 * s, y - 18 * s, 52 * s, 12 * s, 3 * s).fill(color);
  // 포탑·포신
  g.circle(x, y - 22 * s, 9 * s).fill(color);
  g.circle(x, y - 22 * s, 9 * s).stroke({ color: INK, width: 1.2 * s, alpha: 0.6 });
  g.rect(dir > 0 ? x + 6 * s : x - 34 * s, y - 24 * s, 28 * s, 3.5 * s).fill(INK);
}

function gun(g: Graphics, x: number, y: number, color: number, s: number, dir: number): void {
  g.ellipse(x, y + 2 * s, 26 * s, 8 * s).fill({ color: INK, alpha: 0.22 });
  g.circle(x - 10 * s, y - 5 * s, 6 * s).fill(INK);
  g.circle(x + 10 * s, y - 5 * s, 6 * s).fill(INK);
  g.rect(x - 16 * s, y - 14 * s, 32 * s, 7 * s).fill(color);
  // 비스듬한 포신
  const bx = x + dir * 6 * s,
    by = y - 14 * s;
  g.moveTo(bx, by)
    .lineTo(bx + dir * 26 * s, by - 18 * s)
    .stroke({ color: INK, width: 4 * s });
}

function truck(g: Graphics, x: number, y: number, color: number, s: number): void {
  g.ellipse(x, y + 2 * s, 28 * s, 8 * s).fill({ color: INK, alpha: 0.22 });
  g.circle(x - 14 * s, y - 3 * s, 5 * s).fill(INK);
  g.circle(x + 14 * s, y - 3 * s, 5 * s).fill(INK);
  g.rect(x - 22 * s, y - 16 * s, 44 * s, 11 * s).fill(color);
  // 하늘을 향한 대공포
  g.moveTo(x, y - 16 * s)
    .lineTo(x + 8 * s, y - 44 * s)
    .stroke({ color: INK, width: 3 * s });
  g.moveTo(x - 6 * s, y - 16 * s)
    .lineTo(x + 2 * s, y - 44 * s)
    .stroke({ color: INK, width: 3 * s });
}

function hull(g: Graphics, x: number, y: number, color: number, s: number, dir: number): void {
  g.poly([
    x - 60 * s,
    y - 10 * s,
    x + 60 * s,
    y - 10 * s,
    x + 46 * s,
    y + 6 * s,
    x - 46 * s,
    y + 6 * s,
  ]).fill(0x3a4048);
  g.rect(x - 24 * s, y - 26 * s, 34 * s, 16 * s).fill(color);
  g.rect(dir > 0 ? x + 14 * s : x - 44 * s, y - 20 * s, 30 * s, 4 * s).fill(INK);
}

function plane(g: Graphics, x: number, y: number, ang: number, color: number, s: number): void {
  const c = Math.cos(ang),
    sn = Math.sin(ang);
  const pt = (px: number, py: number) => [
    x + (px * c - py * sn) * s,
    y + (px * sn + py * c) * s * 0.6,
  ];
  const poly = (pts: number[][]) => g.poly(pts.flatMap(([px, py]) => pt(px, py)));
  poly([
    [26, 0],
    [16, -3],
    [-22, -3],
    [-22, 3],
    [16, 3],
  ]).fill(color);
  poly([
    [8, -3],
    [-6, -26],
    [-12, -26],
    [-4, -3],
  ]).fill(color);
  poly([
    [8, 3],
    [-6, 26],
    [-12, 26],
    [-4, 3],
  ]).fill(color);
  poly([
    [-16, -2],
    [-22, -10],
    [-26, -10],
    [-22, -2],
  ]).fill(INK);
  poly([
    [-16, 2],
    [-22, 10],
    [-26, 10],
    [-22, 2],
  ]).fill(INK);
}

function drawBoom(g: Graphics, b: Boom, now: number): void {
  const k = (now - b.at) / BOOM_MS;
  if (k < 0 || k >= 1) return;
  const r = (30 + 120 * Math.sqrt(k)) * b.size;
  if (!b.sky) {
    // 충격파 고리(땅에 납작하게)
    g.ellipse(b.x, b.y, r * 1.6, r * 0.6).stroke({
      color: 0xfff2c4,
      width: 4 * b.size,
      alpha: 0.5 * (1 - k),
    });
    // 흙·연기 기둥
    for (let i = 0; i < 4; i++)
      g.circle(
        b.x + (i - 1.5) * 18 * b.size,
        b.y - r * (0.4 + i * 0.25),
        r * (0.45 - i * 0.05),
      ).fill({
        color: 0x3b3632,
        alpha: 0.55 * (1 - k),
      });
  }
  // 불덩이
  g.circle(b.x, b.y - (b.sky ? 0 : r * 0.3), r * (1 - k * 0.5) * 0.7).fill({
    color: FIRE,
    alpha: 0.85 * (1 - k),
  });
  g.circle(b.x, b.y - (b.sky ? 0 : r * 0.3), r * 0.35 * (1 - k)).fill({
    color: FLASH,
    alpha: 1 - k,
  });
}

function drawBlaze(g: Graphics, b: Blaze, now: number): void {
  const age = now - b.at;
  if (age < 0) return;
  const life = 1 - age / FIRE_MS;
  const s = b.size * Math.min(1, age / 800);
  // 연기 기둥(올라가며 퍼짐)
  for (let i = 0; i < 5; i++) {
    const k = (((now / 2400 + i / 5) % 1) + 1) % 1;
    g.circle(
      b.x + Math.sin(k * 3 + i) * 14 * s,
      b.y - 30 * s - k * 220 * s,
      (14 + k * 46) * s,
    ).fill({
      color: 0x2c2a2a,
      alpha: 0.35 * (1 - k) * life,
    });
  }
  // 불꽃(깜빡임)
  const f = 0.75 + 0.25 * Math.sin(now / 70 + b.x);
  g.ellipse(b.x, b.y - 10 * s, 22 * s * f, 14 * s * f).fill({ color: FIRE, alpha: 0.8 * life });
  g.ellipse(b.x, b.y - 14 * s, 11 * s * f, 8 * s * f).fill({ color: FLASH, alpha: 0.9 * life });
}
