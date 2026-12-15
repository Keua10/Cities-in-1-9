import { CHUNK_SIZE } from '../core/constants';
import type { World } from '../world/world';
import { DIRS } from '../world/build';
import {
  capacityOf,
  facilityKindOfCode,
  isAnchor,
  isFacilityAnchor,
  levelOfCode,
  zoneOfCode,
} from './buildings';
import {
  DISCHARGE_RADIUS,
  PIPE_REACH,
  FAC_RIVER_PUMP,
  PIPE_SEWER,
  PIPE_UPKEEP,
  PIPE_WATER,
  WATER_SPECS,
} from './config/water';
import { FACILITY_SPECS, touchesRoadTiles, touchesWater } from './facilities';
import { rangeOffsets } from './utilityRange';
import { baseKind } from './config/tiers';
import type { PowerField } from './power';
const reach = rangeOffsets(PIPE_REACH);

const key = (x: number, y: number) => `${x},${y}`;
interface PipeNode {
  x: number;
  y: number;
  mask: number;
  water: number;
  sewer: number;
}
interface Network {
  capacity: number;
  load: number;
  pollution: number;
}
interface Consumer {
  x: number;
  y: number;
  span: number;
  demand: number;
  water: number;
  sewer: number;
}
interface Plant {
  output: number;
  x: number;
  y: number;
  kind: number;
  networks: number[];
  active: boolean;
  /** 꺼져 있는 이유. 비어 있으면 가동 중이다 (수정사항 12). */
  missing: string[];
}
export interface WaterStatus {
  supply: number;
  drainage: number;
  contamination: number;
  /** 상수관·하수관 반경 안인가(용량이 0이어도 — 범위 표시용). */
  inWater?: boolean;
  inSewer?: boolean;
}
const EMPTY: WaterStatus = { supply: 0, drainage: 0, contamination: 0 };

/** 배관 연결과 건물 정원만으로 재구성한다. 입주율 감소로 수요까지 줄어드는 순환을 피한다. */
export class WaterField {
  power: PowerField | null = null;
  readonly coverage = new Map<string, WaterStatus>();
  revision = -1;
  readonly nodes = new Map<string, PipeNode>();
  private water: Network[] = [];
  private sewer: Network[] = [];
  private consumers = new Map<string, Consumer>();
  private plants: Plant[] = [];

  /** 이 배관 종류(PIPE_WATER/PIPE_SEWER)로 실제 가동 중인 시설이 있는가. 튜토리얼 완료 판정용. */
  hasActivePlant(pipe: number): boolean {
    return this.plants.some((p) => p.active && WATER_SPECS[p.kind]?.pipe === pipe);
  }
  summary = {
    supply: 0,
    drainage: 0,
    contaminatedBuildings: 0,
    demand: 0,
    waterCapacity: 0,
    sewerCapacity: 0,
    pipeCount: 0,
  };

  ensure(world: World): void {
    if (this.revision === world.utilityRevision) return;
    this.rebuild(world);
  }

  rebuild(world: World): void {
    this.nodes.clear();
    this.coverage.clear();
    this.consumers.clear();
    this.plants = [];
    const parcels = world.pipeParcels().sort((a, b) => a.cy - b.cy || a.cx - b.cx);
    let pipeCount = 0;
    for (const p of parcels)
      for (let i = 0; i < p.pipes!.length; i++) {
        const mask = p.pipes![i];
        if (mask < 1 || mask > 3) continue;
        const x = p.cx * CHUNK_SIZE + (i % CHUNK_SIZE),
          y = p.cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE);
        this.nodes.set(key(x, y), { x, y, mask, water: -1, sewer: -1 });
        pipeCount += mask === 3 ? 2 : 1;
      }
    this.water = this.flood(world, PIPE_WATER, 'water');
    this.sewer = this.flood(world, PIPE_SEWER, 'sewer');
    for (const p of world.developedParcels().sort((a, b) => a.cy - b.cy || a.cx - b.cx)) {
      if (!p.bld) continue;
      for (let i = 0; i < p.bld.length; i++) {
        const code = p.bld[i];
        const x = p.cx * CHUNK_SIZE + (i % CHUNK_SIZE),
          y = p.cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE);
        if (isAnchor(code)) {
          const span = levelOfCode(code);
          this.consumers.set(key(x, y), {
            x,
            y,
            span,
            demand: capacityOf(zoneOfCode(code), span),
            water: -1,
            sewer: -1,
          });
        } else if (isFacilityAnchor(code)) {
          const kind = facilityKindOfCode(code),
            spec = WATER_SPECS[kind];
          if (!spec) continue;
          const span = FACILITY_SPECS[kind].span;
          const networks = this.touching(x, y, span, spec.pipe === PIPE_WATER ? 'water' : 'sewer');
          const power = spec.passive ? 1 : (this.power?.supplyAt(x, y) ?? 1);
          /*
           * 꺼진 이유를 **하나씩** 기록한다 (수정사항 12).
           *
           * 예전에는 "가동 중지: 전기·도로·배관·하천 연결 확인" 한 줄이라
           * 네 가지 중 무엇이 문제인지 플레이어가 하나씩 지워가며 찾아야 했다.
           * 실제로 전선이 안 닿아 꺼진 방류구를 배관 문제로 오해하기 쉽다.
           */
          const missing: string[] = [];
          if (power <= 0) missing.push('전기 미연결');
          if (!touchesRoadTiles(world, x, y, span)) missing.push('도로 미접');
          if (spec.needsWater && !touchesWater(world, x, y, span)) missing.push('하천 미접');
          if (networks.length === 0)
            missing.push(spec.pipe === PIPE_WATER ? '상수관 미연결' : '하수관 미연결');
          const active = missing.length === 0;
          this.plants.push({
            x,
            y,
            kind,
            networks,
            active,
            missing,
            output: spec.capacity * power,
          });
          if (!active) continue;
          // 여러 독립 관망에 닿으면 용량을 나눠 연결한다. 용량을 중복 지급하지 않는다.
          const groups = spec.pipe === PIPE_WATER ? this.water : this.sewer;
          for (const id of networks)
            groups[id].capacity += (spec.capacity * power) / networks.length;
        }
      }
    }
    let demand = 0;
    for (const c of this.consumers.values()) {
      for (const type of ['water', 'sewer'] as const) {
        const groups = type === 'water' ? this.water : this.sewer;
        const ids = this.touching(c.x, c.y, c.span, type);
        ids.sort((a, b) => groups[b].capacity - groups[a].capacity || a - b);
        c[type] = ids[0] ?? -1;
        if (c[type] >= 0) groups[c[type]].load += c.demand;
      }
      demand += c.demand;
    }
    // 상·하수도는 깊이가 달라 옆에 닿거나 겹쳐도 섞이지 않는다(피드백 2차). 오염은 하천 방류로만.
    for (const pump of this.plants) {
      if (!pump.active || baseKind(pump.kind) !== FAC_RIVER_PUMP) continue;
      let pollution = 0;
      for (const outlet of this.plants) {
        const spec = WATER_SPECS[outlet.kind];
        if (
          !outlet.active ||
          spec.pipe !== PIPE_SEWER ||
          !outlet.networks.some((id) => this.sewer[id].load > 0)
        )
          continue;
        const distance = Math.hypot(pump.x - outlet.x, pump.y - outlet.y);
        pollution += spec.pollution * Math.max(0, 1 - distance / DISCHARGE_RADIUS);
      }
      for (const id of pump.networks) {
        const contribution = pump.output / pump.networks.length;
        this.water[id].pollution = Math.min(
          1,
          this.water[id].pollution +
            (Math.min(1, pollution) * contribution) / this.water[id].capacity,
        );
      }
    }
    let supplied = 0,
      drained = 0,
      contaminatedBuildings = 0;
    for (const c of this.consumers.values()) {
      const s = this.statusAt(c.x, c.y);
      supplied += c.demand * s.supply;
      drained += c.demand * s.drainage;
      if (s.contamination > 0 && s.supply > 0) contaminatedBuildings++;
    }
    this.summary = {
      supply: demand ? supplied / demand : 0,
      drainage: demand ? drained / demand : 0,
      contaminatedBuildings,
      demand,
      waterCapacity: this.water.reduce((sum, n) => sum + n.capacity, 0),
      sewerCapacity: this.sewer.reduce((sum, n) => sum + n.capacity, 0),
      pipeCount,
    };
    const owners = new Map<string, { water: number; sewer: number }>();
    for (const n of this.nodes.values()) {
      for (const [dx, dy] of reach) {
        const k = key(n.x + dx, n.y + dy),
          prev = owners.get(k) ?? { water: -1, sewer: -1 };
        for (const type of ['water', 'sewer'] as const) {
          const groups = type === 'water' ? this.water : this.sewer;
          const a = n[type],
            b = prev[type];
          if (
            a >= 0 &&
            (b < 0 ||
              groups[a].capacity > groups[b].capacity ||
              (groups[a].capacity === groups[b].capacity && a < b))
          )
            prev[type] = a;
        }
        owners.set(k, prev);
      }
    }
    for (const [k, o] of owners) {
      const w = this.water[o.water],
        s = this.sewer[o.sewer];
      this.coverage.set(k, {
        supply: w ? Math.min(1, w.capacity / Math.max(1, w.load)) : 0,
        drainage: s ? Math.min(1, s.capacity / Math.max(1, s.load)) : 0,
        contamination: w?.pollution ?? 0,
        inWater: !!w,
        inSewer: !!s,
      });
    }
    // A building is connected when any footprint tile is in range. Show its actual allocated network.
    for (const c of this.consumers.values())
      for (let dy = 0; dy < c.span; dy++)
        for (let dx = 0; dx < c.span; dx++) {
          this.coverage.set(key(c.x + dx, c.y + dy), this.statusAt(c.x, c.y));
        }
    this.revision = world.utilityRevision;
  }

  /** 이어진 배관끼리(도로처럼 직접 이은 곳만, 옆에 닿기만 한 것은 따로) 연결망을 나눈다. */
  private flood(world: World, mask: 1 | 2, type: 'water' | 'sewer'): Network[] {
    const groups: Network[] = [];
    for (const node of this.nodes.values()) {
      if (!(node.mask & mask) || node[type] >= 0) continue;
      const id = groups.length;
      groups.push({ capacity: 0, load: 0, pollution: 0 });
      node[type] = id;
      const queue = [node];
      for (let head = 0; head < queue.length; head++) {
        const current = queue[head];
        for (const [dx, dy] of DIRS) {
          const next = this.nodes.get(key(current.x + dx, current.y + dy));
          if (!next || !(next.mask & mask) || next[type] >= 0) continue;
          if (!world.pipesConnected(current.x, current.y, next.x, next.y, mask)) continue;
          next[type] = id;
          queue.push(next);
        }
      }
    }
    return groups;
  }

  private touching(x: number, y: number, span: number, type: 'water' | 'sewer'): number[] {
    const ids = new Set<number>();
    const add = (tx: number, ty: number) => {
      const id = this.nodes.get(key(tx, ty))?.[type] ?? -1;
      if (id >= 0) ids.add(id);
    };
    for (let dy = 0; dy < span; dy++)
      for (let dx = 0; dx < span; dx++) for (const [rx, ry] of reach) add(x + dx + rx, y + dy + ry);
    return [...ids].sort((a, b) => a - b);
  }

  statusAt(tx: number, ty: number): WaterStatus {
    const c = this.consumers.get(key(tx, ty));
    if (!c) return EMPTY;
    const w = this.water[c.water],
      s = this.sewer[c.sewer];
    return {
      supply: w ? Math.min(1, w.capacity / Math.max(1, w.load)) : 0,
      drainage: s ? Math.min(1, s.capacity / Math.max(1, s.load)) : 0,
      contamination: w?.pollution ?? 0,
      inWater: !!w,
      inSewer: !!s,
    };
  }

  /** 이 연결망에 일하는 정수장·처리장이 하나도 없는가(배관만 깔려 있음). */
  networkDry(tx: number, ty: number, type: 'water' | 'sewer'): boolean {
    const node = this.nodes.get(key(tx, ty));
    const id = node?.[type] ?? -1;
    const g = (type === 'water' ? this.water : this.sewer)[id];
    return !!g && g.capacity <= 0;
  }

  /**
   * 하천으로 실제 오수를 내보내고 있는 지점들 (수정사항 11).
   * 오염 범위를 화면에 그리는 쪽에서 쓴다 — 시뮬레이션과 같은 값을 본다.
   */
  dischargePoints(): Array<{ x: number; y: number; span: number; strength: number }> {
    const out: Array<{ x: number; y: number; span: number; strength: number }> = [];
    for (const plant of this.plants) {
      const spec = WATER_SPECS[plant.kind];
      if (!plant.active || spec.pipe !== PIPE_SEWER || spec.pollution <= 0) continue;
      if (!plant.networks.some((id) => this.sewer[id].load > 0)) continue;
      out.push({
        x: plant.x,
        y: plant.y,
        span: FACILITY_SPECS[plant.kind].span,
        strength: spec.pollution,
      });
    }
    return out;
  }

  contaminationAt(tx: number, ty: number): number {
    const s = this.statusAt(tx, ty);
    return s.contamination * s.supply;
  }

  pipePollution(tx: number, ty: number): number {
    const node = this.nodes.get(key(tx, ty));
    return node ? (this.water[node.water]?.pollution ?? 0) : 0;
  }

  facilityStatus(tx: number, ty: number): string {
    const plant = this.plants.find((p) => p.x === tx && p.y === ty);
    if (!plant) return '가동 중지';
    if (!plant.active) return `가동 중지: ${plant.missing.join(' · ')}`;
    const spec = WATER_SPECS[plant.kind];
    const groups = spec.pipe === PIPE_WATER ? this.water : this.sewer;
    const load = plant.networks.reduce((sum, id) => sum + groups[id].load, 0);
    const capacity = plant.networks.reduce((sum, id) => sum + groups[id].capacity, 0);
    return `가동 · 연결망 수요 ${Math.round(load).toLocaleString('ko-KR')} / 용량 ${Math.round(capacity).toLocaleString('ko-KR')}${load > capacity ? ' · 용량 부족' : ''}`;
  }

  get upkeep(): number {
    return this.summary.pipeCount * PIPE_UPKEEP;
  }
}
