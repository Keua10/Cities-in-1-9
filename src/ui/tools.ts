import { constructionSeconds, formatDuration } from '../sim/construction';
import { audio } from '../audio/audio';
import { pickTile } from '../core/pick';
import type { WorldRenderer } from '../render/worldRenderer';
import { canPlaceFacility, FACILITY_SPECS } from '../sim/facilities';
import type { MacroSim } from '../sim/macro';
import { PIPE_COST, PIPE_SEWER, PIPE_WATER, WATER_SPECS } from '../sim/config/water';
import { POWER_SPECS, WIRE_COST } from '../sim/config/power';
import { RUNWAY_COST, TAXIWAY_COST } from '../sim/config/transport';
import { METRO_STATION_COST, METRO_TUNNEL_COST } from '../sim/metro';
import type { UtilityMode } from '../render/utilityLayer';
import { MAX_HEIGHT } from '../core/constants';
import { chunkIndexOf } from '../core/iso';
import {
  COST_ZONE,
  START_BOOST_BUILD,
  TERRAIN_COST,
  TERRAIN_SOFT_TILES,
} from '../sim/simConstants';
import {
  Build,
  canConnectRoads,
  canPlaceAirfieldSurface,
  canPlaceRoad,
  roadCostAt,
  canPlaceZone,
  DIRS,
  type PlaceResult,
  type RoadProbe,
} from '../world/build';
import { isWater } from '../world/terrain';
import { formatMoney } from './money';
import { FOOD_SPECS } from '../sim/config/food';
import { DIFFICULTY_NAMES, isMineKind, MINE_SPECS, RESOURCE_NAMES } from '../sim/config/resources';
import { footprintFertility } from '../sim/food';
import type { World } from '../world/world';
import {
  applyAutoBuild,
  AUTO_BUILD_MAX_SIDE,
  chunkRectOf,
  planAutoBuild,
  type AutoBuildPlan,
} from '../sim/autoBuild';
import { CHUNK_SIZE } from '../core/constants';
import {
  areaTiles,
  guideTiles,
  lineTiles,
  MAX_AREA_SIDE,
  MAX_LINE_TILES,
  placementShape,
  type PlacementPlan,
  type PlacementShape,
  type PlanTile,
  type Point,
  type TileState,
} from './placement';

export type ToolId =
  | 'metroTunnel'
  | 'metroStation'
  | 'metroErase'
  | 'metroView'
  | 'select'
  | 'signalInstall'
  | 'signalRemove'
  | 'road'
  | 'zoneR'
  | 'zoneC'
  | 'zoneI'
  | 'facility'
  | 'runway'
  | 'taxiway'
  | 'bulldoze'
  | 'waterPipe'
  | 'sewerPipe'
  | 'pipeErase'
  | 'wire'
  | 'wireErase'
  | 'terrainRaise'
  | 'terrainLower'
  | 'autoBuild';

const TOOL_VALUE: Partial<Record<ToolId, number>> = {
  road: Build.Road,
  zoneR: Build.ZoneR,
  zoneC: Build.ZoneC,
  zoneI: Build.ZoneI,
  runway: Build.Runway,
  taxiway: Build.Taxiway,
};

export const TOOL_LABELS: Record<ToolId, string> = {
  metroTunnel: '지하철 터널',
  metroStation: '지하철역',
  metroErase: '지하철 철거',
  metroView: '지하철 보기',
  signalInstall: '신호등 설치',
  signalRemove: '신호등 제거',
  select: '선택',
  road: '도로',
  zoneR: '주거',
  zoneC: '상업',
  zoneI: '공업',
  facility: '시설',
  runway: '공항 활주로',
  taxiway: '공항 유도로',
  bulldoze: '철거',
  waterPipe: '상수도관',
  sewerPipe: '하수도관',
  pipeErase: '배관 철거',
  wire: '전선',
  wireErase: '전선 철거',
  terrainRaise: '지형 높이기',
  terrainLower: '지형 낮추기',
  autoBuild: '자동 건설',
};

/** 확정 뒤 안내 문구의 동사. 철거 도구가 "N칸 건설 완료" 라고 말하면 안 된다. */
const TOOL_VERBS: Partial<Record<ToolId, string>> = {
  bulldoze: '철거',
  wireErase: '철거',
  pipeErase: '철거',
  metroErase: '철거',
  zoneR: '지정',
  zoneC: '지정',
  zoneI: '지정',
  terrainRaise: '정리',
  terrainLower: '정리',
};

const MESSAGE_MS = 2500;

/** 칸 하나를 어떻게 처리할지. 미리보기와 실제 건설이 **같은 함수**를 본다. */
interface TileVerdict {
  state: TileState;
  reason: string;
  cost: number;
}

const SKIP: TileVerdict = { state: 'skip', reason: '', cost: 0 };

function blocked(reason: string): TileVerdict {
  return { state: 'blocked', reason, cost: 0 };
}

function buildable(cost: number): TileVerdict {
  return { state: 'build', reason: '', cost };
}

/** 화면에 그릴 선택 상태. 렌더러는 이것만 본다. */
export interface PlacementPreview {
  shape: PlacementShape;
  anchor: Point | null;
  tiles: readonly PlanTile[];
  guide: readonly Point[];
  /** 같은 그림인지 싸게 판정하려고 들고 다니는 서명. */
  key: string;
}

/** 확정 바가 읽는 요약. */
export interface PlacementSummary {
  active: boolean;
  title: string;
  detail: string;
  canConfirm: boolean;
}

/** 꾹-드래그 한 번에 표시할 수 있는 최대 채 수. */
const MAX_STAMPS = 30;

export class Tools {
  metroSelection: string | null = null;
  get metroMode(): boolean {
    return this.tool.startsWith('metro');
  }
  inspectMode: UtilityMode = 'off';
  tool: ToolId = 'select';
  facilityKind = 0;
  /** 확정으로 무언가 지어졌을 때(튜토리얼이 듣는다). */
  onPlaced?: (tool: ToolId, kind: number) => void;

  private message = '';
  private messageAt = 0;

  /* ---------- 두 점 선택 상태 ---------- */
  private pos1: Point | null = null;
  private pos2: Point | null = null;
  /**
   * 꾹 누른 뒤 드래그로 표시한 여러 위치(한 채짜리 도구). 시작점 기준 span 간격으로 맞춰
   * 서로 겹치지 않는다. 2개 이상이면 확정 한 번에 모두 짓는다.
   */
  private multi: Point[] = [];
  private stampOrigin: Point | null = null;
  private stampLast: Point | null = null;
  /** 마우스가 가리키는 칸. pos2 를 찍기 전 미리보기에만 쓴다(터치에는 없다). */
  private hover: Point | null = null;
  /*
   * 계획은 한 프레임에 세 번 읽힌다(오버레이·확정 바·확정 버튼). 1,000칸짜리
   * 범위를 그때마다 다시 계산하면 그것만으로 프레임이 흔들린다. 입력이 그대로면
   * 결과도 그대로이므로 서명이 같을 때는 지난 계산을 돌려준다.
   */
  private planCache: PlacementPlan | null = null;
  private previewCache: PlacementPreview | null = null;
  private cacheKey = '';

  constructor(
    private world: World,
    private renderer: WorldRenderer,
    private sim: MacroSim,
  ) {}

  /**
   * 입력 계층에 알리는 동작 방식.
   *
   * 이제 **모든 건설 도구가 'tap'** 이다. 한 손가락 드래그는 언제나 지도 이동이고,
   * 짧은 탭만 점을 찍는다. 도구를 든 채로 지도를 못 움직이던 문제가 여기서 끝난다.
   */
  isPainting(): boolean | 'tap' {
    if (this.tool === 'select' || this.tool === 'metroView') return false;
    return 'tap';
  }

  get shape(): PlacementShape {
    return placementShape(this.tool);
  }

  get cityLevel(): number {
    return this.sim.cityLevel;
  }

  get utilityMode(): UtilityMode {
    if (this.metroMode) return 'off';
    if (
      this.tool === 'wire' ||
      this.tool === 'wireErase' ||
      (this.tool === 'facility' && POWER_SPECS[this.facilityKind])
    )
      return 'power';
    if (this.tool === 'facility' && isMineKind(this.facilityKind)) return 'resources';
    if (this.tool === 'sewerPipe') return 'sewer';
    if (this.tool === 'waterPipe' || this.tool === 'pipeErase') return 'water';
    const water = this.tool === 'facility' ? WATER_SPECS[this.facilityKind] : null;
    if (water) return water.pipe === PIPE_WATER ? 'water' : 'sewer';
    return this.inspectMode;
  }

  setTool(tool: ToolId): void {
    this.tool = tool;
    this.clearSelection();
    this.message = '';
  }

  activeMessage(now: number): string {
    if (this.message && now - this.messageAt <= MESSAGE_MS) return this.message;
    if (this.multiCount)
      return `오른쪽 ✓ 를 누르면 표시한 ${this.multiCount}곳을 한 번에 짓습니다 · ✕ 로 취소`;
    if (this.pos1) {
      return this.pos2
        ? '오른쪽 ✓ 를 눌러 건설, ✕ 로 취소 · 지도를 다시 눌러 끝점을 옮길 수 있습니다'
        : this.shape === 'line'
          ? '밝게 표시된 일직선 위에서 끝점을 한 번 더 누르세요'
          : '반대쪽 모서리를 한 번 더 눌러 범위를 정하세요';
    }
    if (this.metroMode)
      return this.tool === 'metroTunnel'
        ? '지하철 터널 · 시작점과 끝점을 눌러 일직선으로 연결합니다'
        : this.tool === 'metroView'
          ? '지하철 지도 · 역을 연결한 뒤 노선을 지정합니다.'
          : '지도를 눌러 역을 놓거나 제거합니다';
    if (this.utilityMode !== 'off' && this.shape === 'none') {
      if (this.utilityMode === 'resources')
        return '자원 매장지 · 주황=철 · 흰색=석탄 · 노랑=석유 · 진할수록 많이 남음 · 테두리가 굵을수록 깊음(높은 단계 광산 필요) · 검정=다 캠';
      return this.utilityMode === 'power' ? '' : '';
    }
    if (this.shape === 'line')
      return '시작점을 누르세요 · 두 점을 이어 일직선으로 놓습니다 · 꾹 누른 채 끌어도 됩니다';
    if (this.tool === 'autoBuild')
      return '자동 건설할 청크를 누르세요 · 다른 청크를 한 번 더 누르면 최대 3×3청크까지 넓어집니다';
    if (this.shape === 'area')
      return '한쪽 모서리를 누르세요 · 두 점이 사각형 범위가 됩니다 · 꾹 누른 채 끌어도 됩니다';
    if (this.shape === 'single')
      return this.canStamp()
        ? '위치를 누른 뒤 ✓ · 꾹 누른 채 끌면 여러 채를 한 번에 표시합니다'
        : '위치를 선택한 뒤 ✓ 건설 확인을 누르세요';
    return '';
  }

  /* ---------------------------------------------------------------- *
   * 선택
   * ---------------------------------------------------------------- */

  /** 입력 계층이 부르는 진입점. 짧은 탭 한 번 = 점 하나. */
  tapAtWorld(wx: number, wy: number): void {
    const t = pickTile(this.world, wx, wy);
    this.tapTile(t.tx, t.ty);
  }

  tapTile(tx: number, ty: number): void {
    this.invalidatePlan();
    const shape = this.shape;
    if (shape === 'none') return;
    if (shape === 'single') {
      this.multi = [];
      this.pos1 = { tx, ty };
      this.pos2 = { tx, ty };
      return;
    }
    if (!this.pos1) {
      this.pos1 = { tx, ty };
      this.pos2 = null;
      return;
    }
    // 이미 끝점이 있어도 다시 찍으면 옮겨진다. 한 칸 어긋났다고 처음부터
    // 다시 찍게 만들 이유가 없다.
    this.pos2 = { tx, ty };
  }

  /** 마우스 hover. 끝점을 찍기 전에 결과를 미리 보여준다. */
  hoverTile(tile: Point | null): void {
    if (tile?.tx === this.hover?.tx && tile?.ty === this.hover?.ty) return;
    this.hover = tile;
    // 자동 건설은 서명(청크 범위)이 같으면 지난 계획을 그대로 쓴다.
    if (this.tool !== 'autoBuild') this.invalidatePlan();
  }

  /**
   * 튜토리얼 가이드용. 지금 선택을 건드리지 않고 "이 도구로 여기를 고르면 어떻게 되나"를 본다.
   * 결과는 미리보기·확정과 같은 계산(plan)이다.
   */
  probe(tool: ToolId, kind: number, a: Point, b: Point): PlacementPlan | null {
    const saved = {
      tool: this.tool,
      kind: this.facilityKind,
      pos1: this.pos1,
      pos2: this.pos2,
      multi: this.multi,
      hover: this.hover,
    };
    this.tool = tool;
    this.facilityKind = kind;
    this.pos1 = a;
    this.pos2 = b;
    this.multi = [];
    this.invalidatePlan();
    const plan = this.plan();
    this.tool = saved.tool;
    this.facilityKind = saved.kind;
    this.pos1 = saved.pos1;
    this.pos2 = saved.pos2;
    this.multi = saved.multi;
    this.hover = saved.hover;
    this.invalidatePlan();
    return plan;
  }

  hasSelection(): boolean {
    return this.pos1 !== null;
  }

  clearSelection(): void {
    this.pos1 = null;
    this.pos2 = null;
    this.multi = [];
    this.stampOrigin = null;
    this.stampLast = null;
    this.invalidatePlan();
  }

  /* ---------------------------------------------------------------- *
   * 꾹 누른 뒤 드래그 — 한 번에 여러 개 표시 (피드백 2차)
   *
   * 그냥 드래그는 언제나 지도 이동이다. 제자리에서 잠깐 누르고 있으면(입력 계층이
   * 판정) 그때부터 손가락을 따라 표시가 늘어난다. 확정은 여전히 ✓ 한 번이다.
   *   한 채짜리 도구: 시작 자리에서 건물 크기만큼씩 띄워 지나간 자리마다 하나씩
   *   두 점 도구(도로·배관·구역 등): 누른 곳이 시작점, 손가락이 끝점
   * ---------------------------------------------------------------- */

  canStamp(): boolean {
    const shape = this.shape;
    if (shape === 'line' || shape === 'area') return true;
    return shape === 'single' && (this.tool === 'facility' || this.tool === 'metroStation');
  }

  private stampSpan(): number {
    return this.tool === 'facility' ? FACILITY_SPECS[this.facilityKind].span : 1;
  }

  stampStart(wx: number, wy: number): void {
    const t = pickTile(this.world, wx, wy);
    this.clearSelection();
    this.pos1 = { tx: t.tx, ty: t.ty };
    if (this.shape === 'single') {
      this.pos2 = this.pos1;
      this.multi = [this.pos1];
      this.stampOrigin = this.pos1;
      this.stampLast = { tx: 0, ty: 0 };
    }
    this.invalidatePlan();
  }

  stampMove(wx: number, wy: number): void {
    const t = pickTile(this.world, wx, wy);
    if (!this.pos1) return;
    if (this.shape !== 'single') {
      if (this.pos2?.tx === t.tx && this.pos2?.ty === t.ty) return;
      this.pos2 = { tx: t.tx, ty: t.ty };
      this.invalidatePlan();
      return;
    }
    const o = this.stampOrigin,
      last = this.stampLast;
    if (!o || !last) return;
    const span = this.stampSpan();
    // 격자 좌표(시작점에서 몇 채 떨어졌나). 빠르게 끌어 건너뛴 칸도 채운다.
    const gx = Math.round((t.tx - o.tx) / span),
      gy = Math.round((t.ty - o.ty) / span);
    if (gx === last.tx && gy === last.ty) return;
    const steps = Math.max(Math.abs(gx - last.tx), Math.abs(gy - last.ty));
    for (let i = 1; i <= steps; i++) {
      if (this.multi.length >= MAX_STAMPS) break;
      const cx = Math.round(last.tx + ((gx - last.tx) * i) / steps),
        cy = Math.round(last.ty + ((gy - last.ty) * i) / steps);
      const at = { tx: o.tx + cx * span, ty: o.ty + cy * span };
      if (!this.multi.some((m) => m.tx === at.tx && m.ty === at.ty)) this.multi.push(at);
    }
    this.stampLast = { tx: gx, ty: gy };
    this.invalidatePlan();
  }

  stampEnd(): void {
    this.stampLast = null;
    if (this.shape !== 'single' && this.pos1 && !this.pos2) this.pos2 = this.pos1;
    this.invalidatePlan();
  }

  /** 꾹-드래그로 2개 이상 표시했으면 그 수, 아니면 0. */
  get multiCount(): number {
    return this.shape === 'single' && this.multi.length > 1 ? this.multi.length : 0;
  }

  /** 계획을 다시 계산해야 한다. 세계가 바뀌는 곳(확정)에서도 부른다. */
  private invalidatePlan(): void {
    this.cacheKey = '';
    this.planCache = null;
    this.previewCache = null;
  }

  private selectionKey(): string {
    if (!this.pos1) return '';
    const end = this.pos2 ?? this.hover ?? this.pos1;
    if (this.tool === 'autoBuild') {
      // 청크 단위로만 바뀐다. 칸마다 다시 계획하면 마우스를 움직일 때마다 버벅인다.
      const r = chunkRectOf(this.pos1, end);
      return `autoBuild|${r.cx0},${r.cy0},${r.cx1},${r.cy1}|${this.pos2 ? 1 : 0}`;
    }
    return `${this.tool}|${this.pos1.tx},${this.pos1.ty}|${end.tx},${end.ty}|${this.pos2 ? 1 : 0}|${this.multi.length}`;
  }

  /* ---------------------------------------------------------------- *
   * 계획 — 미리보기와 확정이 같은 계산을 쓴다
   * ---------------------------------------------------------------- */

  plan(): PlacementPlan | null {
    const shape = this.shape;
    if (!this.pos1 || shape === 'none') return null;
    const key = this.selectionKey();
    if (key === this.cacheKey && this.planCache) return this.planCache;
    this.cacheKey = key;
    this.previewCache = null;
    const end = this.pos2 ?? this.hover ?? this.pos1;
    if (this.tool === 'autoBuild') return (this.planCache = this.autoPlanFor(this.pos1, end));
    const raw =
      shape === 'single'
        ? { tiles: this.multi.length > 1 ? this.multi : [this.pos1], truncated: false }
        : shape === 'line'
          ? lineTiles(this.pos1, end)
          : areaTiles(this.pos1, end);

    /*
     * 도로는 칸 하나하나가 독립이 아니다. 앞 칸과 이어지는지(비탈 규칙)까지
     * 봐야 하고, 그 판정은 **아직 짓지 않은 앞 칸도 도로로 쳐야** 맞다.
     * 그래서 계획선을 따라가며 "여기까지 지었다고 치면" 을 넘긴다.
     */
    const planned = new Set<string>();
    const order = new Map<string, number>();
    raw.tiles.forEach((t, i) => order.set(`${t.tx},${t.ty}`, i));
    /*
     * **여기까지** 이었다고 치는 지점. 선 전체를 이미 이어진 것으로 보면
     * 아직 오지도 않은 칸 때문에 앞 칸이 막힌다(비탈 검사는 양쪽 이웃을 본다).
     * 드래그 시절과 같이 앞에서부터 한 칸씩 이어 나가며 판정한다.
     */
    let linkedUpto = -1;
    const probe: RoadProbe = {
      road: (tx, ty) => this.world.getBuild(tx, ty) === Build.Road || planned.has(`${tx},${ty}`),
      linked: (ax, ay, bx, by) => {
        if (this.world.roadsConnected(ax, ay, bx, by)) return true;
        const a = order.get(`${ax},${ay}`);
        const b = order.get(`${bx},${by}`);
        return (
          a !== undefined &&
          b !== undefined &&
          Math.abs(a - b) === 1 &&
          Math.max(a, b) <= linkedUpto
        );
      },
    };

    const tiles: PlanTile[] = [];
    let cost = 0;
    let buildCount = 0;
    let skipCount = 0;
    let blockedCount = 0;
    let reason = '';
    let prev: Point | null = null;

    for (let i = 0; i < raw.tiles.length; i++) {
      const t = raw.tiles[i];
      let v = this.verdict(t.tx, t.ty);
      if (v.state !== 'blocked' && this.tool === 'road' && prev && probe.road(prev.tx, prev.ty)) {
        const link = canConnectRoads(this.world, prev.tx, prev.ty, t.tx, t.ty, probe);
        if (!link.ok && link.reason) v = blocked(link.reason);
        else if (link.ok) linkedUpto = i;
      }
      if (v.state === 'build') {
        buildCount++;
        cost += v.cost;
        if (this.tool === 'road') planned.add(`${t.tx},${t.ty}`);
      } else if (v.state === 'skip') {
        skipCount++;
        if (this.tool === 'road') planned.add(`${t.tx},${t.ty}`);
      } else {
        blockedCount++;
        if (!reason) reason = v.reason;
      }
      tiles.push({ tx: t.tx, ty: t.ty, state: v.state });
      prev = t;
    }

    /*
     * 이어줄 쌍의 수. 이미 놓인 두 도로를 잇기만 하는 선택도 정당한 건설이다
     * (돈이 안 나갈 뿐이다). 그래서 지을 칸이 0 이어도 확정을 막지 않는다.
     */
    let links = 0;
    if (this.tool === 'road') {
      for (let i = 1; i < tiles.length; i++) {
        const a = tiles[i - 1];
        const b = tiles[i];
        if (a.state === 'blocked' || b.state === 'blocked') continue;
        if (!probe.road(a.tx, a.ty) || !probe.road(b.tx, b.ty)) continue;
        if (!this.world.roadsConnected(a.tx, a.ty, b.tx, b.ty)) links++;
      }
    }
    if (this.tool === 'waterPipe' || this.tool === 'sewerPipe') {
      const type = this.tool === 'waterPipe' ? PIPE_WATER : PIPE_SEWER;
      for (let i = 1; i < tiles.length; i++) {
        const a = tiles[i - 1];
        const b = tiles[i];
        if (a.state === 'blocked' || b.state === 'blocked') continue;
        // 이미 있는 배관 두 칸을 지나가면 둘을 잇는다(돈 없이).
        if (
          a.state === 'skip' &&
          b.state === 'skip' &&
          !this.world.pipesConnected(a.tx, a.ty, b.tx, b.ty, type)
        )
          links++;
      }
    }

    this.planCache = {
      shape,
      tiles,
      buildCount,
      skipCount,
      blockedCount,
      links,
      cost: this.tool === 'metroTunnel' ? buildCount * METRO_TUNNEL_COST : cost,
      reason,
      truncated: raw.truncated,
      warning: buildCount > 0 ? this.planWarning(tiles) : '',
    };
    return this.planCache;
  }

  /**
   * 지을 수는 있지만 결과가 학생 예상과 다를 때의 경고.
   *
   * 예전에는 이 두 가지를 **돈을 쓰고 난 뒤에야** 알 수 있었다.
   *   - 도로에 안 닿은 시설: canPlaceFacility 가 warning 을 돌려주지만 아무도
   *     읽지 않아, 학생은 가동 중지된 시설을 보고서야 이유를 찾았다.
   *   - 상·하수도관 혼합: 같은 칸에 겹칠 때만 확정 후 알렸고, 4방향으로
   *     맞닿기만 해도 오염된다는 사실은 끝내 알려주지 않았다(water.ts 규칙).
   */
  /* ---------------- 자동 건설 ---------------- */

  private autoPlan: AutoBuildPlan | null = null;

  /**
   * 자동 건설 계획. 미리보기는 청크 테두리(지을 곳 초록·못 짓는 곳 빨강)와 새 도로만 칠한다.
   * 칸 수 대신 청크 수를 세고, 비용은 계획 전체(도로·지구·관·전선·시설)다.
   */
  private autoPlanFor(a: Point, b: Point): PlacementPlan {
    const rect = chunkRectOf(a, b);
    const auto = planAutoBuild(this.world, this.sim, rect);
    this.autoPlan = auto;
    const tiles: PlanTile[] = [];
    for (const c of auto.chunks) {
      const state = c.problem ? 'blocked' : 'build';
      const x0 = c.cx * CHUNK_SIZE,
        y0 = c.cy * CHUNK_SIZE;
      for (let i = 0; i < CHUNK_SIZE; i++) {
        tiles.push({ tx: x0 + i, ty: y0, state });
        tiles.push({ tx: x0 + i, ty: y0 + CHUNK_SIZE - 1, state });
        if (i > 0 && i < CHUNK_SIZE - 1) {
          tiles.push({ tx: x0, ty: y0 + i, state });
          tiles.push({ tx: x0 + CHUNK_SIZE - 1, ty: y0 + i, state });
        }
      }
    }
    if (auto.ok) for (const [tx, ty] of auto.roads) tiles.push({ tx, ty, state: 'build' });
    const ok = auto.chunks.filter((c) => !c.problem).length;
    const bad = auto.chunks.length - ok;
    return {
      shape: 'area',
      tiles,
      buildCount: auto.ok ? ok : 0,
      skipCount: 0,
      blockedCount: bad,
      links: 0,
      cost: auto.ok ? auto.cost : 0,
      reason: auto.ok ? '' : auto.reason,
      truncated: false,
      warning:
        auto.ok && bad > 0
          ? `${bad}청크는 제외(${auto.chunks.find((c) => c.problem)!.problem})`
          : '',
    };
  }

  private confirmAutoBuild(): void {
    const plan = this.plan();
    const auto = this.autoPlan;
    if (!plan || !auto || !auto.ok) {
      this.note(plan?.reason || auto?.reason || '지을 수 없습니다');
      this.clearSelection();
      return;
    }
    const result = applyAutoBuild(this.world, this.sim, auto);
    this.invalidatePlan();
    this.autoPlan = null;
    if (result.bounds) {
      const { x0, y0, x1, y1 } = result.bounds;
      for (let y = y0 - 1; y <= y1 + 1; y++)
        for (let x = x0 - 1; x <= x1 + 1; x++) this.renderer.invalidateTile(x, y);
      this.renderer.forceRedraw();
    }
    this.note(result.message, result.ok ? 'none' : 'deny');
    if (result.ok) {
      audio.play('build');
      this.onPlaced?.(this.tool, 0);
    }
    this.clearSelection();
  }

  private planWarning(tiles: readonly PlanTile[]): string {
    if (this.tool === 'facility' && this.pos1) {
      const r = canPlaceFacility(
        this.world,
        this.pos1.tx,
        this.pos1.ty,
        this.facilityKind,
        this.cityLevel,
      );
      return r.ok && r.warning ? r.warning : '';
    }
    void tiles;
    return '';
  }

  private foodPreviewKey = '';
  private foodPreviewText = '';

  /**
   * 식량 시설을 놓기 전에 그 자리의 비옥도와 예상 생산량을 보여준다.
   * 같은 땅이라도 하천 가까이에 두면 훨씬 많이 거둔다는 걸 놓기 전에 안다.
   * 발자국 전체(최대 25칸)를 읽으므로 자리가 바뀔 때만 다시 계산한다.
   */
  /** 광산을 고를 때: 커서 청크의 매장지와 남은 양. */
  private minePreview(): string {
    const mine = MINE_SPECS[this.facilityKind];
    if (!mine || !this.pos1) return '';
    const { deposit, remaining } = this.sim.resources.depositInfo(this.pos1.tx, this.pos1.ty);
    if (!deposit) return '';
    return ` · ${RESOURCE_NAMES[deposit.resource]} 매장지(${DIFFICULTY_NAMES[deposit.difficulty]}) 남은 양 ${Math.round(remaining).toLocaleString('ko-KR')} · ${mine.output}/일`;
  }

  private foodPreview(): string {
    const food = FOOD_SPECS[this.facilityKind];
    if (!food || !this.pos1 || food.output <= 0) return '';
    const key = `${this.facilityKind}@${this.pos1.tx},${this.pos1.ty}`;
    if (key !== this.foodPreviewKey) {
      this.foodPreviewKey = key;
      if (food.fertilityWeight <= 0) {
        this.foodPreviewText = ` · 식량 ${food.output.toLocaleString('ko-KR')}/일`;
      } else {
        const f = footprintFertility(
          this.pos1.tx,
          this.pos1.ty,
          FACILITY_SPECS[this.facilityKind].span,
        );
        const out = Math.round(food.output * (1 - food.fertilityWeight + food.fertilityWeight * f));
        this.foodPreviewText = ` · 비옥도 ${Math.round(f * 100)}% · 식량 약 ${out.toLocaleString('ko-KR')}/일`;
      }
    }
    return this.foodPreviewText;
  }

  /** 렌더러가 그릴 것. 같은 그림이면 key 가 같아서 다시 그리지 않는다. */
  placementPreview(): PlacementPreview | null {
    const shape = this.shape;
    if (!this.pos1 || shape === 'none') return null;
    const plan = this.plan();
    if (!plan) return null;
    if (this.previewCache) return this.previewCache;
    let tiles = plan.tiles;
    if (this.multiCount) {
      // 여러 채: 각 자리의 발자국 전체를 그 자리 판정 색으로 칠한다.
      const span = this.stampSpan();
      tiles = [];
      for (const t of plan.tiles)
        for (let dy = 0; dy < span; dy++)
          for (let dx = 0; dx < span; dx++)
            tiles.push({ tx: t.tx + dx, ty: t.ty + dy, state: t.state });
    }
    this.previewCache = {
      shape,
      anchor: this.multiCount ? null : this.pos1,
      tiles,
      guide: shape === 'line' && !this.pos2 ? guideTiles(this.pos1) : [],
      key: `${this.cacheKey}|${plan.blockedCount},${plan.buildCount}`,
    };
    return this.previewCache;
  }

  summary(): PlacementSummary {
    const plan = this.plan();
    if (!plan || !this.pos1) return { active: false, title: '', detail: '', canConfirm: false };
    if (this.tool === 'autoBuild') {
      const auto = this.autoPlan;
      if (!auto || !auto.ok)
        return {
          active: true,
          title: '자동 건설',
          detail: plan.reason || '지을 수 없습니다',
          canConfirm: false,
        };
      const facilities = auto.facilities.length;
      let detail =
        auto.cost > this.sim.money
          ? `${formatMoney(auto.cost, true)} · 자금 부족`
          : `${formatMoney(auto.cost, true)} (시설 ${formatMoney(auto.facilityCost, true)})`;
      if (plan.warning) detail += ` · ⚠ ${plan.warning}`;
      if (!this.pos2)
        detail += ` · 반대쪽 청크를 눌러 넓힐 수 있습니다(최대 ${AUTO_BUILD_MAX_SIDE}×${AUTO_BUILD_MAX_SIDE}청크)`;
      return {
        active: true,
        title: `자동 건설 ${plan.buildCount}청크 · 도로 ${auto.roads.length} · 지구 ${auto.zones.length} · 시설 ${facilities}곳`,
        detail,
        canConfirm: auto.cost <= this.sim.money,
      };
    }
    const facilityLike = this.tool === 'facility' || this.tool === 'metroStation';
    const label =
      this.tool === 'facility' ? FACILITY_SPECS[this.facilityKind].name : TOOL_LABELS[this.tool];
    const parts: string[] = [];
    if (facilityLike && this.multiCount) {
      parts.push(`${plan.buildCount}채`);
      if (plan.blockedCount > 0) parts.push(`불가 ${plan.blockedCount}`);
    } else if (facilityLike) {
      const span = this.tool === 'facility' ? FACILITY_SPECS[this.facilityKind].span : 1;
      if (plan.buildCount > 0) parts.push(`${span}×${span}`);
    } else if (plan.buildCount > 0) parts.push(`${plan.buildCount}칸`);
    if (plan.buildCount === 0 && plan.links > 0) parts.push(`연결 ${plan.links}`);
    if (plan.skipCount > 0) parts.push(`유지 ${plan.skipCount}`);
    if (plan.blockedCount > 0 && !facilityLike) parts.push(`불가 ${plan.blockedCount}`);
    const cost = plan.cost;
    let detail =
      plan.buildCount === 0
        ? plan.links > 0
          ? '이미 놓인 도로를 잇습니다 · ₩0'
          : plan.reason || '지을 칸이 없습니다'
        : cost > this.sim.money
          ? `${formatMoney(cost, true)} · 자금 부족`
          : formatMoney(cost, true);
    if (facilityLike && plan.buildCount > 0) {
      const seconds = constructionSeconds(this.tool === 'metroStation' ? 26 : this.facilityKind);
      const boosted = this.sim.startBoostLeftMs > 0;
      detail += ` · 공사 ${formatDuration(boosted ? seconds / START_BOOST_BUILD : seconds)}${boosted ? ' (버닝)' : ''}`;
    }
    if (this.tool === 'facility' && plan.buildCount > 0)
      detail += this.foodPreview() + this.minePreview();
    if (plan.warning) detail += ` · ⚠ ${plan.warning}`;
    if (plan.truncated && plan.shape === 'line')
      detail += ` · 한 번에 최대 ${MAX_LINE_TILES}칸, 나머지는 이어서 놓으세요`;
    else if (plan.truncated) detail += ` · 한 번에 최대 ${MAX_AREA_SIDE}×${MAX_AREA_SIDE}칸`;
    return {
      active: true,
      title: `${label} ${parts.join(' · ') || '범위 선택 중'}`,
      detail,
      canConfirm: (plan.buildCount > 0 || plan.links > 0) && plan.cost <= this.sim.money,
    };
  }

  /* ---------------------------------------------------------------- *
   * 확정
   * ---------------------------------------------------------------- */

  confirmPlacement(): void {
    this.invalidatePlan();
    if (this.tool === 'autoBuild') {
      this.confirmAutoBuild();
      return;
    }
    if (this.shape === 'single' && this.multiCount) {
      const plan = this.plan();
      const spots = plan ? plan.tiles.filter((t) => t.state === 'build') : [];
      let placed = 0;
      for (const t of spots) {
        const before = this.sim.money;
        this.applySingle(t.tx, t.ty);
        if (this.sim.money < before) placed++;
      }
      const skipped = (plan?.tiles.length ?? 0) - placed;
      this.note(
        placed === 0
          ? plan?.reason || '지을 수 있는 자리가 없습니다'
          : skipped > 0
            ? `${placed}채 공사 시작 · ${skipped}곳은 짓지 못했습니다`
            : `${placed}채 공사 시작`,
        placed === 0 || skipped > 0 ? 'deny' : 'none',
      );
      if (placed > 0) this.onPlaced?.(this.tool, this.facilityKind);
      this.clearSelection();
      return;
    }
    if (this.shape === 'single' && this.pos1) {
      const { tx, ty } = this.pos1;
      const before = this.sim.money;
      this.applySingle(tx, ty);
      if (this.sim.money < before) this.onPlaced?.(this.tool, this.facilityKind);
      this.clearSelection();
      return;
    }
    const plan = this.plan();
    if (!plan) return;
    if (plan.buildCount === 0 && plan.links === 0) {
      this.note(plan.reason || '지을 수 있는 칸이 없습니다');
      this.clearSelection();
      return;
    }

    let placed = 0;
    let linked = 0;
    let prev: Point | null = null;
    for (const t of plan.tiles) {
      if (t.state === 'build' && this.apply(t.tx, t.ty)) placed++;
      if (
        this.tool === 'road' &&
        prev &&
        t.state !== 'blocked' &&
        this.world.getBuild(prev.tx, prev.ty) === Build.Road &&
        this.world.getBuild(t.tx, t.ty) === Build.Road &&
        canConnectRoads(this.world, prev.tx, prev.ty, t.tx, t.ty).ok &&
        this.world.connectRoads(prev.tx, prev.ty, t.tx, t.ty)
      ) {
        linked++;
        this.refresh(prev.tx, prev.ty);
        this.refresh(t.tx, t.ty);
      }
      // 배관도 도로처럼: 이번에 그은 줄의 이웃 칸끼리만 잇는다(이미 있던 배관을 지나가면 거기서 이어진다).
      if (
        (this.tool === 'waterPipe' || this.tool === 'sewerPipe') &&
        prev &&
        t.state !== 'blocked' &&
        this.world.connectPipes(
          prev.tx,
          prev.ty,
          t.tx,
          t.ty,
          this.tool === 'waterPipe' ? PIPE_WATER : PIPE_SEWER,
        )
      )
        linked++;
      prev = t.state === 'blocked' ? null : t;
    }
    this.invalidatePlan();
    if (placed > 0 || linked > 0) this.onPlaced?.(this.tool, this.facilityKind);

    if (!this.message || performance.now() - this.messageAt > MESSAGE_MS) {
      const short = plan.buildCount - placed;
      const verb = TOOL_VERBS[this.tool] ?? '건설';
      if (short > 0) this.note(`${placed}칸 ${verb} · ${short}칸은 하지 못했습니다`, 'deny');
      else if (placed === 0) this.note(`${linked}곳을 이었습니다`, 'none');
      else if (plan.warning) this.note(`${placed}칸 ${verb} · ⚠ ${plan.warning}`, 'deny');
      else this.note(`${placed}칸 ${verb} 완료`, 'none');
    }
    this.clearSelection();
  }

  cancelPlacement(): void {
    this.clearSelection();
    this.note('선택 취소', 'none');
  }

  /* ---------------------------------------------------------------- *
   * 칸 하나의 판정 — 미리보기가 거짓말하지 않게 실제 규칙만 쓴다
   * ---------------------------------------------------------------- */

  /**
   * 지형 수정 한 칸의 값. **이번에 고르는 넓이** 에 따라 오른다 (수정사항 10).
   * 넓이는 지금 선택 중인 직사각형에서 읽는다 — 미리보기와 실제 과금이 같다.
   */
  private terrainUnitCost(): number {
    const end = this.pos2 ?? this.hover ?? this.pos1;
    let n = 1;
    if (this.pos1 && end) {
      const w = Math.min(MAX_AREA_SIDE, Math.abs(end.tx - this.pos1.tx) + 1);
      const h = Math.min(MAX_AREA_SIDE, Math.abs(end.ty - this.pos1.ty) + 1);
      n = w * h;
    }
    return Math.round(TERRAIN_COST * (1 + (n - 1) / TERRAIN_SOFT_TILES));
  }

  private verdict(tx: number, ty: number): TileVerdict {
    if (!this.world.isExplored(chunkIndexOf(tx), chunkIndexOf(ty)))
      return blocked('아직 개척하지 않은 땅입니다');

    switch (this.tool) {
      case 'facility': {
        const r = canPlaceFacility(this.world, tx, ty, this.facilityKind, this.cityLevel);
        return r.ok
          ? buildable(FACILITY_SPECS[this.facilityKind].cost)
          : blocked(r.reason || '건설 불가');
      }
      case 'metroStation': {
        const r = this.sim.metro.canPlaceStation(tx, ty);
        return r.ok ? buildable(METRO_STATION_COST) : blocked(r.reason);
      }
      case 'metroErase':
      case 'signalInstall':
      case 'signalRemove':
        return buildable(0);
      case 'road': {
        const cur = this.world.getBuild(tx, ty);
        if (cur === Build.Road) return SKIP;
        // 원래 있던 것은 없애지 않는다. 지구·시설 위로 도로를 덧그리면 예전에는
        // 그 자리가 조용히 헐렸다 — 학생이 제 도시를 지우는 사고의 원인이었다.
        if (cur !== Build.None) return blocked('먼저 철거해야 합니다');
        // 물 위는 다리로 놓인다(폭 한도·곧게만은 canPlaceRoad / canConnectRoads 가 본다).
        const r = canPlaceRoad(this.world, tx, ty);
        if (!r.ok) return blocked(r.reason || '여기에는 놓을 수 없습니다');
        return buildable(roadCostAt(this.world, tx, ty));
      }
      case 'runway':
      case 'taxiway': {
        const value = TOOL_VALUE[this.tool]!;
        if (this.world.getBuild(tx, ty) === value) return SKIP;
        const r = canPlaceAirfieldSurface(this.world, tx, ty, value);
        if (!r.ok) return blocked(r.reason || '여기에는 놓을 수 없습니다');
        return buildable(value === Build.Runway ? RUNWAY_COST : TAXIWAY_COST);
      }
      case 'zoneR':
      case 'zoneC':
      case 'zoneI': {
        const value = TOOL_VALUE[this.tool]!;
        const cur = this.world.getBuild(tx, ty);
        if (cur === value) return SKIP;
        // 다른 지구 위에 바로 덮어쓸 수 있다 (수정사항 8). 그 위의 건물은
        // setBuild 가 알아서 헐어준다 — 철거 도구를 한 번 더 들 이유가 없다.
        const r = canPlaceZone(this.world, tx, ty, value);
        if (!r.ok) return blocked(r.reason || '여기에는 지정할 수 없습니다');
        return buildable(COST_ZONE);
      }
      case 'terrainRaise':
      case 'terrainLower': {
        /*
         * 지형 수정 (수정사항 10).
         *
         * 이미 무언가 지어진 칸은 손대지 않는다. 도로·건물 밑의 고도를 바꾸면
         * 비탈 규칙이 통째로 깨지고, 학생 눈에는 길이 공중에 뜬다. 먼저 철거하면
         * 그만이다 — 막는 것이 아니라 순서를 정해 주는 것이다.
         */
        if (this.world.getBuild(tx, ty) !== Build.None)
          return blocked('먼저 철거해야 지형을 고칠 수 있습니다');
        if (isWater(this.world.getTile(tx, ty))) return blocked('물 위의 지형은 고칠 수 없습니다');
        const h = this.world.getHeight(tx, ty);
        const next = h + (this.tool === 'terrainRaise' ? 1 : -1);
        if (next < 0) return blocked('더 낮출 수 없습니다');
        if (next > MAX_HEIGHT) return blocked('더 높일 수 없습니다');
        return buildable(this.terrainUnitCost());
      }
      case 'bulldoze':
        if (this.sim.construction?.at(tx, ty))
          return blocked('공사 중입니다 · 선택 도구로 눌러 공사를 취소하세요');
        return this.world.getBuild(tx, ty) === Build.None ? SKIP : buildable(0);
      case 'wire':
        return this.world.getWire(tx, ty) ? SKIP : buildable(WIRE_COST);
      case 'wireErase':
        return this.world.getWire(tx, ty) ? buildable(0) : SKIP;
      case 'waterPipe':
      case 'sewerPipe': {
        const bit = this.tool === 'waterPipe' ? PIPE_WATER : PIPE_SEWER;
        return this.world.getPipe(tx, ty) & bit ? SKIP : buildable(PIPE_COST);
      }
      case 'pipeErase':
        return this.world.getPipe(tx, ty) === 0 ? SKIP : buildable(0);
      case 'metroTunnel':
        return this.sim.metro.state.tunnels[`${tx},${ty}`] ? SKIP : buildable(0);
      default:
        return SKIP;
    }
  }

  /* ---------------------------------------------------------------- *
   * 한 채짜리 도구 (시설·지하철역·신호등) — 위치 선택 후 확인
   * ---------------------------------------------------------------- */

  facilityPreviewAt(
    tx: number,
    ty: number,
  ): { tx: number; ty: number; kind: number; ok: boolean } | null {
    if (this.multiCount) return null;
    if (this.shape === 'single' && this.pos1) {
      tx = this.pos1.tx;
      ty = this.pos1.ty;
    }
    if (this.tool === 'metroStation')
      return { tx, ty, kind: 26, ok: this.sim.metro.canPlaceStation(tx, ty).ok };
    if (this.tool !== 'facility') return null;
    const kind = this.facilityKind;
    return { tx, ty, kind, ok: canPlaceFacility(this.world, tx, ty, kind, this.cityLevel).ok };
  }

  private applySingle(tx: number, ty: number): void {
    if (this.tool === 'metroStation') {
      this.noteResult(this.sim.construction.start(tx, ty, 26, this.cityLevel));
      return;
    }
    if (this.tool === 'metroErase') {
      const result = this.sim.metro.edit(tx, ty, 'erase');
      this.note(result.message, result.ok ? 'none' : 'deny');
      this.metroSelection = `${tx},${ty}`;
      return;
    }
    if (this.tool === 'signalInstall' || this.tool === 'signalRemove') {
      if (!this.sim.setRoadSignal(tx, ty, this.tool === 'signalInstall'))
        this.note('신호등은 도로에서만 설치·제거할 수 있습니다.');
      else
        this.note(
          this.tool === 'signalInstall' ? '신호등 설치 지정' : '신호등 제거 · 자동 설치 제외',
          'none',
        );
      return;
    }
    if (this.tool === 'facility') this.applyFacility(tx, ty);
  }

  /* ---------------------------------------------------------------- *
   * 실제 건설 — 확정 버튼을 누른 뒤에만 여기에 온다
   * ---------------------------------------------------------------- */

  /** 한 칸을 실제로 짓는다. 지었으면 true. */
  private apply(tx: number, ty: number): boolean {
    if (this.tool === 'metroTunnel') {
      const result = this.sim.metro.edit(tx, ty, 'tunnel');
      if (!result.ok) this.note(result.message);
      return result.ok;
    }
    if (this.tool === 'wire' || this.tool === 'wireErase') {
      const present = this.tool === 'wire';
      if (this.world.getWire(tx, ty) === present) return false;
      if (present && !this.sim.spend(WIRE_COST)) {
        this.note('돈이 모자랍니다');
        return false;
      }
      this.world.setWire(tx, ty, present);
      this.feedback(tx, ty, present ? 'build' : 'demolish');
      return true;
    }
    if (this.tool === 'waterPipe' || this.tool === 'sewerPipe' || this.tool === 'pipeErase') {
      const current = this.world.getPipe(tx, ty);
      const mask =
        this.tool === 'pipeErase'
          ? 0
          : current | (this.tool === 'waterPipe' ? PIPE_WATER : PIPE_SEWER);
      if (current === mask) return false;
      if (mask !== 0 && !this.sim.spend(PIPE_COST)) {
        this.note('돈이 모자랍니다');
        return false;
      }
      this.world.setPipe(tx, ty, mask);
      this.feedback(tx, ty, mask === 0 ? 'demolish' : 'build');
      return true;
    }

    if (this.tool === 'terrainRaise' || this.tool === 'terrainLower') {
      const h = this.world.getHeight(tx, ty);
      const next = h + (this.tool === 'terrainRaise' ? 1 : -1);
      if (next < 0 || next > MAX_HEIGHT) return false;
      if (!this.sim.spend(this.terrainUnitCost())) {
        this.note('돈이 모자랍니다');
        return false;
      }
      this.world.setHeight(tx, ty, next);
      this.refresh(tx, ty);
      this.feedback(tx, ty, 'build');
      return true;
    }

    if (this.tool === 'bulldoze') {
      // 공사 중인 칸은 철거로 지우지 않는다. 공사 창의 "공사 취소" 로만 취소한다.
      if (this.sim.construction?.at(tx, ty)) return false;
      if (this.world.getBuild(tx, ty) === Build.None) return false;
      const facility = this.world.buildingCovering(tx, ty);
      this.world.setBuild(tx, ty, Build.None);
      if (facility && facility.kind !== null) {
        this.refreshArea(facility.tx, facility.ty, facility.span);
      } else {
        this.refresh(tx, ty);
      }
      this.feedback(tx, ty, 'demolish');
      return true;
    }

    const value = TOOL_VALUE[this.tool];
    if (value === undefined) return false;

    const airfield = value === Build.Runway || value === Build.Taxiway;
    const result: PlaceResult =
      value === Build.Road
        ? canPlaceRoad(this.world, tx, ty)
        : airfield
          ? canPlaceAirfieldSurface(this.world, tx, ty, value)
          : canPlaceZone(this.world, tx, ty, value);

    if (!result.ok) {
      if (result.reason) this.note(result.reason);
      return false;
    }

    const cost =
      value === Build.Road
        ? roadCostAt(this.world, tx, ty)
        : value === Build.Runway
          ? RUNWAY_COST
          : value === Build.Taxiway
            ? TAXIWAY_COST
            : COST_ZONE;
    if (!this.sim.spend(cost)) {
      this.note('돈이 모자랍니다');
      return false;
    }

    this.world.setBuild(tx, ty, value);
    this.refresh(tx, ty);
    this.feedback(tx, ty, 'build');
    return true;
  }

  private applyFacility(tx: number, ty: number): void {
    const warning = canPlaceFacility(this.world, tx, ty, this.facilityKind, this.cityLevel).warning;
    const message = this.sim.construction.start(tx, ty, this.facilityKind, this.cityLevel);
    this.noteResult(message, warning);
    this.refreshArea(tx, ty, FACILITY_SPECS[this.facilityKind].span);
  }

  /** 공사 창의 "공사 취소". 예약해 둔 땅을 비우고 다시 그린다. 공사비는 돌려주지 않는다. */
  cancelConstruction(tx: number, ty: number): boolean {
    const job = this.sim.construction.cancel(tx, ty);
    if (!job) return false;
    this.refreshArea(job.tx, job.ty, job.span);
    this.renderer.forceRedraw();
    this.feedback(job.tx, job.ty, 'demolish');
    return true;
  }

  private refreshArea(tx: number, ty: number, span: number): void {
    for (let dy = -1; dy <= span; dy++) {
      for (let dx = -1; dx <= span; dx++) {
        this.renderer.invalidateTile(tx + dx, ty + dy);
      }
    }
  }

  /** 한 칸을 놓았을 때의 소리와 애니메이션 (수정사항 2). */
  private feedback(tx: number, ty: number, kind: 'build' | 'demolish'): void {
    // 검사 스크립트는 렌더러를 흉내만 내므로 이 레이어가 없을 수 있다.
    this.renderer.effects?.push({ kind, tx, ty, span: 1 }, performance.now());
    audio.play(kind);
  }

  private refresh(tx: number, ty: number): void {
    this.renderer.invalidateTile(tx, ty);
    for (const dir of DIRS) {
      this.renderer.invalidateTile(tx + dir[0], ty + dir[1]);
    }
  }

  /**
   * 화면 아래 안내 문구.
   *
   * 실패는 소리로 먼저 안다 — 메시지는 읽기 전에 사라지기도 한다. 그래서 거부음은
   * **실패와 경고에만** 낸다. 예전에는 "20칸 건설 완료" 에도 거부음이 났다.
   */
  /** 소리 없이 조금 오래(약 7초) 보여주는 안내. 스타트 버닝 시작 같은 알림에 쓴다. */
  announce(text: string): void {
    this.message = text;
    this.messageAt = performance.now() + 4500;
  }

  private note(text: string, sound: 'deny' | 'none' = 'deny'): void {
    this.message = text;
    this.messageAt = performance.now();
    if (text && sound === 'deny') audio.play('deny');
  }

  /** construction.start 처럼 성공·실패를 문자열로만 돌려주는 호출의 결과. */
  private noteResult(message: string, warning = ''): void {
    const ok = message.includes('착공');
    if (ok && warning) this.note(`${message} · ⚠ ${warning}`, 'deny');
    else this.note(message, ok ? 'none' : 'deny');
  }
}

export { bindConstructionMenu as bindToolButtons } from './constructionMenu';
