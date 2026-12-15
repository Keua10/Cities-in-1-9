import { Container, Graphics } from 'pixi.js';
import type { Camera } from '../core/camera';
import {
  BASE_CHUNK_SPAN,
  CHUNK_MESH_BUDGET,
  CHUNK_SIZE,
  HEIGHT_UNIT,
  MAX_HEIGHT,
  RENDER_MARGIN_PX,
  TILE_HH,
  TILE_HW,
} from '../core/constants';
import {
  chunkIndexOf,
  chunkKey,
  localIndexOf,
  tileToWorldX,
  tileToWorldY,
  visibleChunkRange,
} from '../core/iso';
import type { DisasterSim } from '../sim/disasters';
import { FACILITY_SPECS } from '../sim/facilities';
import type { TrafficSim } from '../sim/traffic/trafficSim';
import type { Vehicle } from '../sim/traffic/vehicles';
import type { PlacementPreview } from '../ui/tools';
import { Build, DIRS, makeTopResolver, type TopResolver } from '../world/build';
import { makeSlopeSampler, surfaceAt, type SlopeSampler } from '../world/slope';
import type { World } from '../world/world';
import type { TileAtlas } from './atlas';
import type { BuildingAtlas } from './buildingAtlas';
import { combineStructureAtlas } from './structureMesh';
import { StructureLayer } from './structureLayer';
import { TerrainStructureScene } from './terrainStructureScene';
import type { StructureMesh } from './structureMesh';
import { ChunkMesh } from './chunkMesh';
import type { FacilityAtlas } from './facilityAtlas';
import { IncidentLayer } from './incidentLayer';
import { PedestrianLayer } from './pedestrianLayer';
import { SignalLayer } from './signalLayer';
import { MetroLayer } from './metroLayer';
import type { MetroNetwork } from '../sim/metro';
import type { TerritorySystem } from '../sim/territory';
import { parseChunkKey } from '../core/iso';
import type { VehicleAtlas } from './vehicleAtlas';
import { VehicleMesh } from './vehicleMesh';
import { BuildingAlertLayer } from './buildingAlertLayer';
import { EffectLayer } from './effectLayer';
import { PollutionLayer } from './pollutionLayer';
import { UtilityLayer, type UtilityMode } from './utilityLayer';
import { ResourceLayer } from './resourceLayer';
import { dedupePath } from './dedupePath';
import type { MacroSim } from '../sim/macro';
import type { PowerField } from '../sim/power';
import type { WaterField } from '../sim/water';

export interface RenderStats {
  sceneRebuilds: number;
  sceneBuildMs: number;
  visibleChunks: number;
  loadedMeshes: number;
  foggedChunks: number;
  /** 화면에 그려지고 있는 건물 수. 3.1단계에서 추가. */
  visibleBuildings: number;
  /** 화면에 그려지고 있는 시설 수. 3.3단계에서 추가. */
  visibleFacilities: number;
}

/** 시설 도구를 든 동안 커서 아래에 보여줄 배치 미리보기. */
export interface FacilityPreview {
  tx: number;
  ty: number;
  kind: number;
  /** 놓을 수 있으면 초록, 없으면 빨강. */
  ok: boolean;
}

/** 청크 하나가 덮는 큰 다이아몬드의 꼭짓점 4개. */
function chunkDiamond(cx: number, cy: number): number[] {
  const t0x = cx * CHUNK_SIZE;
  const t0y = cy * CHUNK_SIZE;
  const t1x = t0x + CHUNK_SIZE - 1;
  const t1y = t0y + CHUNK_SIZE - 1;
  return [
    tileToWorldX(t0x, t0y),
    tileToWorldY(t0x, t0y) - TILE_HH,
    tileToWorldX(t1x, t0y) + TILE_HW,
    tileToWorldY(t1x, t0y),
    tileToWorldX(t1x, t1y),
    tileToWorldY(t1x, t1y) + TILE_HH,
    tileToWorldX(t0x, t1y) - TILE_HW,
    tileToWorldY(t0x, t1y),
  ];
}

export class WorldRenderer {
  setWorldTint(color: number): void {
    this.groundLayer.tint = color;
    this.pedestrianLayer.graphics.tint = color;
  }
  alertAt(wx: number, wy: number) {
    return this.showAlerts && !this.metroMode ? this.alertLayer.hitTest(wx, wy) : null;
  }
  utilityMode: UtilityMode = 'off';
  powerField: PowerField | null = null;
  waterField: WaterField | null = null;
  private waterLayer = new UtilityLayer();
  /** 자원 매장지 지도. main 이 남은 양 함수를 붙인다. */
  readonly resourceLayer = new ResourceLayer();
  /** 오염 범위 (수정사항 11). 도구와 무관하게 항상 켜 둔다. */
  private pollutionLayer = new PollutionLayer();
  showPollution = true;
  /** 설치·철거·신축 애니메이션 (수정사항 2). */
  readonly effects = new EffectLayer();
  /** 문제 건물 위 경고 아이콘 (수정사항 14). */
  private alertLayer = new BuildingAlertLayer();
  showAlerts = true;
  private macro: MacroSim | null = null;
  readonly root = new Container();
  private groundLayer = new Container();
  private fogLayer = new Container();
  private gridLayer = new Graphics();
  private baseBorder: number[] = [];
  private baseBorderKey = '';
  /** 영토 테두리(군사 1단계). 없으면 예전처럼 시작 영토만 그린다. */
  territory: TerritorySystem | null = null;
  private borders: { owned: number[][]; cut: number[][]; capital: number[]; move: number[] } = {
    owned: [],
    cut: [],
    capital: [],
    move: [],
  };
  private cursorLayer = new Graphics();
  /** 시설 배치 미리보기 사각형. 커서 레이어와 따로 둬야 서로 지우지 않는다. */
  private previewLayer = new Graphics();
  /** 두 점 건설의 안내선·선택 범위. */
  private placementLayer = new Graphics();
  private facilityFocusLayer = new Graphics();
  private signalLayer = new SignalLayer();
  metro: MetroNetwork | null = null;
  metroMode = false;
  metroSelection: string | null = null;
  private metroLayer = new MetroLayer();
  private incidentLayer = new IncidentLayer();
  private pedestrianLayer: PedestrianLayer;
  private disasters: DisasterSim | null = null;
  private lastSignalDrawMs = -1;

  private meshes = new Map<string, ChunkMesh>();
  /**
   * 일반 건물과 시설을 실제 깊이순으로 함께 굽는다. 경계에 걸친 부지는
   * 앞쪽 모서리의 청크에 묶어, 그 부지의 모든 지면보다 뒤에 그린다.
   */
  private structures: StructureLayer;
  private scene: TerrainStructureScene;
  private vehicles: VehicleMesh | null = null;
  private traffic: TrafficSim | null = null;
  private fog = new Map<string, Graphics>();

  private lastRangeKey = '';
  private lastZoom = -1;
  private cursorTile: { tx: number; ty: number } | null = null;
  private preview: FacilityPreview | null = null;
  private placement: PlacementPreview | null = null;
  private placementKey = '';
  private facilityFocus: { tx: number; ty: number; span: number } | null = null;

  /** 안개는 늘 켜져 있다(끄면 다른 도시가 다 보여서 없앴다). */
  readonly showFog = true;
  showGrid = false;

  stats: RenderStats = {
    sceneRebuilds: 0,
    sceneBuildMs: 0,
    visibleChunks: 0,
    loadedMeshes: 0,
    foggedChunks: 0,
    visibleBuildings: 0,
    visibleFacilities: 0,
  };

  constructor(
    private world: World,
    private atlas: TileAtlas,
    buildingAtlas: BuildingAtlas,
    facilityAtlas: FacilityAtlas,
  ) {
    this.pedestrianLayer = new PedestrianLayer(buildingAtlas, facilityAtlas);
    this.root.addChild(
      this.groundLayer,
      this.pedestrianLayer.graphics,
      this.fogLayer,
      this.signalLayer.graphics,
      this.incidentLayer.graphics,
      this.gridLayer,
      // 오염은 지형 바로 위, 급수/전력 오버레이 아래에 덧댄다.
      this.pollutionLayer.graphics,
      this.waterLayer.graphics,
      this.resourceLayer.graphics,
      this.effects.graphics,
      this.alertLayer.graphics,
      this.metroLayer.graphics,
      this.cursorLayer,
      this.placementLayer,
      this.previewLayer,
      this.facilityFocusLayer,
    );
    this.groundLayer.interactiveChildren = false;
    this.fogLayer.interactiveChildren = false;
    // 고도가 있으면 청크끼리도 겹친다. 뒤쪽 청크부터 그려야 한다.
    this.groundLayer.sortableChildren = true;
    this.resolveTop = makeTopResolver(world);
    const structureAtlas = combineStructureAtlas(buildingAtlas, facilityAtlas);
    // Source meshes are cached here, but only the globally ordered scene is displayed.
    this.structures = new StructureLayer(new Container(), world, structureAtlas);
    this.scene = new TerrainStructureScene(this.groundLayer, atlas.texture, structureAtlas.texture);
    this.slope = makeSlopeSampler(world);
  }

  attachTraffic(traffic: TrafficSim, atlas: VehicleAtlas): void {
    this.traffic = traffic;
    this.vehicles?.destroy();
    this.vehicles = new VehicleMesh(this.world, atlas);
    this.scene.setVehicleTexture(atlas.texture);
  }
  /** Finder highlight is separate from placement preview and hover selection. */
  setFacilityFocus(f: { tx: number; ty: number; span: number } | null): void {
    this.facilityFocus = f;
    this.drawFacilityFocus(0);
  }
  attachMacro(sim: MacroSim): void {
    this.macro = sim;
  }

  attachDisasters(sim: DisasterSim): void {
    this.disasters = sim;
  }

  private resolveTop: TopResolver;
  /** 경사 도로의 지면 평면·절벽 판정. 청크 메시가 정점을 만들 때 쓴다. */
  private slope: SlopeSampler;
  /**
   * 정점을 다시 구워야 하는 청크.
   *
   * 도로는 원래 UV 만 바꾸면 됐다(그래서 invalidateTile 이 있다). 그런데 비탈에
   * 놓인 도로는 **지면 모양 자체가 달라진다** — 램프가 생기고 그 자리의 흙벽이
   * 사라진다. UV 만 고치면 예전 계단이 그대로 남는다.
   *
   * 매번 통째로 다시 굽지 않으려고, 고도 단이 지나가는 자리에 도로가 걸린
   * 경우에만 여기에 담아 두고 다음 프레임에 한 번만 다시 굽는다.
   */
  private geomDirty = new Set<string>();

  /**
   * 타일 한 칸의 윗면만 다시 그린다. 도로·지구를 놓거나 지울 때 부른다.
   *
   * 청크 전체를 다시 굽지 않는 이유:
   *   writeAllUVs 는 4096칸을 훑고 128KB 짜리 정점 버퍼를 통째로 올린다.
   *   드래그로 도로를 그으면 그게 매 프레임 돌아 아이패드에서 체감된다.
   *   여기서는 UV 8개만 고친다.
   *
   * 화면에 없는 청크는 그냥 넘어간다. 다시 보일 때 새로 구워지면서 반영된다.
   */
  invalidateTile(tx: number, ty: number): void {
    const cx = chunkIndexOf(tx);
    const cy = chunkIndexOf(ty);
    const mesh = this.meshes.get(chunkKey(cx, cy));
    if (!mesh) return;
    const chunk = this.world.peekChunk(cx, cy);
    if (!chunk) return;
    const lx = localIndexOf(tx);
    const ly = localIndexOf(ty);
    mesh.setTile(lx, ly, this.resolveTop(chunk, ly * CHUNK_SIZE + lx, tx, ty));
    if (this.changesSlope(tx, ty)) this.markGeometryDirty(tx, ty);
  }

  /**
   * 이 칸의 변화가 경사 지면을 바꿀 수 있는가.
   *
   * 조건 두 개를 모두 만족할 때만 참이다.
   *   1. 이웃과 고도가 한 단계 어긋나는 자리다(= 램프가 생길 수 있는 자리).
   *   2. 자기 또는 이웃이 지금 도로다(= 램프의 한쪽 끝이 있다).
   * 도로를 헐어도 남은 반대쪽 도로가 2번을 만족시키므로 계단으로 되돌아가는
   * 경우까지 함께 잡힌다.
   */
  private changesSlope(tx: number, ty: number): boolean {
    const h = this.world.sampleHeight(tx, ty);
    let step = false;
    let road = this.world.getBuild(tx, ty) === Build.Road;
    for (const [dx, dy] of DIRS) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (Math.abs(this.world.sampleHeight(nx, ny) - h) === 1) step = true;
      if (this.world.getBuild(nx, ny) === Build.Road) road = true;
    }
    return step && road;
  }

  /** 이 칸과 이웃이 걸친 청크 중 **화면에 올라와 있는 것만** 다시 굽는다. */
  private markGeometryDirty(tx: number, ty: number): void {
    this.touchGeometry(tx, ty);
    for (const [dx, dy] of DIRS) this.touchGeometry(tx + dx, ty + dy);
  }

  private touchGeometry(tx: number, ty: number): void {
    const key = chunkKey(chunkIndexOf(tx), chunkIndexOf(ty));
    // 아직 안 구워진 청크는 담아둘 필요가 없다. 처음 구울 때 현재 지형을 읽는다.
    if (this.meshes.has(key)) this.geomDirty.add(key);
  }

  /** 격자/안개 토글처럼 카메라와 무관한 변화가 생겼을 때 다음 프레임에 다시 그린다. */
  forceRedraw(): void {
    this.lastRangeKey = '';
  }

  setCursorTile(tile: { tx: number; ty: number } | null): void {
    const a = this.cursorTile;
    if (a && tile && a.tx === tile.tx && a.ty === tile.ty) return;
    if (!a && !tile) return;
    this.cursorTile = tile;
    this.drawCursor();
  }

  update(camera: Camera, now: number): void {
    const view = camera.viewBounds(RENDER_MARGIN_PX);
    // 높은 타일은 화면에서 위로 밀려 올라온다. 그만큼 아래쪽을 더 훑어야
    // 화면 밖에 있는 산꼭대기가 잘리지 않는다.
    view.maxY += MAX_HEIGHT * HEIGHT_UNIT;
    const range = visibleChunkRange(view);
    this.waterLayer.update(this.world, this.waterField, this.powerField, this.utilityMode, range);
    this.resourceLayer.update(
      this.world,
      this.utilityMode === 'resources' && !this.metroMode,
      range,
    );
    this.effects.update(this.world, now);
    this.pollutionLayer.update(
      this.world,
      this.waterField,
      range,
      this.showPollution && !this.metroMode,
    );
    this.scene.setOpacity(this.metroMode ? 0.16 : this.utilityMode === 'off' ? 1 : 0.22);
    this.metroLayer.draw(this.world, this.metro, this.metroMode, range, this.metroSelection);
    this.signalLayer.graphics.visible = !this.metroMode;
    this.pedestrianLayer.graphics.visible = !this.metroMode;
    const rangeKey = `${range.cx0},${range.cy0},${range.cx1},${range.cy1}`;
    const zoomChanged = Math.abs(camera.zoom - this.lastZoom) > 0.001;

    let visible = 0;
    let fogged = 0;
    let buildingsShown = 0;
    let facilitiesShown = 0;
    const visibleVehicles: Vehicle[] = [];
    const sceneGround: ChunkMesh[] = [];
    const sceneStructures: StructureMesh[] = [];

    for (let cy = range.cy0; cy <= range.cy1; cy++) {
      for (let cx = range.cx0; cx <= range.cx1; cx++) {
        visible++;
        const key = chunkKey(cx, cy);

        if (this.showFog && !this.world.isExplored(cx, cy)) {
          fogged++;
          this.dropMesh(key);
          this.ensureFog(key, cx, cy);
          continue;
        }

        this.dropFog(key);
        const mesh = this.ensureMesh(key, cx, cy);
        mesh.lastUsed = now;
        this.structures.ensure(key, cx, cy);
        sceneGround.push(mesh);
        const structureSource = this.structures.sourceMesh(key);
        if (structureSource) sceneStructures.push(structureSource);
        const counts = this.structures.counts(key);
        buildingsShown += counts.buildings;
        facilitiesShown += counts.facilities;
        if (this.traffic && this.vehicles && camera.zoom >= 0.55 && !this.metroMode)
          visibleVehicles.push(...this.traffic.vehiclesInChunk(cx, cy));
      }
    }

    this.scene.update(sceneGround, sceneStructures);
    if (this.vehicles) {
      this.vehicles.update(visibleVehicles);
      this.scene.updateVehicles(this.vehicles.sceneData());
    }
    this.stats.sceneRebuilds = this.scene.rebuildCount;
    this.stats.sceneBuildMs = this.scene.lastBuildMs;
    const pulseDue = !!this.territory?.moving && performance.now() - this.lastGridAt > 120;
    if (rangeKey !== this.lastRangeKey || zoomChanged || this.gridDirty || pulseDue) {
      this.lastRangeKey = rangeKey;
      this.lastZoom = camera.zoom;
      this.gridDirty = false;
      this.lastGridAt = performance.now();
      this.drawGrid(range, camera.zoom);
      this.drawCursor();
      this.drawPlacement();
    }
    // 시설 찾기 표식은 선택된 한 곳만 갱신한다. 전체 건물 메시를 다시 굽지
    // 않고도 멀리서 위치가 읽히며, 확대·축소 때도 화면 픽셀 두께를 유지한다.
    if (this.facilityFocus) this.drawFacilityFocus(now);

    this.evict(now, range);
    this.pedestrianLayer.prepare(this.world, {
      cx0: range.cx0 - 1,
      cy0: range.cy0 - 1,
      cx1: range.cx1 + 1,
      cy1: range.cy1 + 1,
    });
    this.pedestrianLayer.draw(this.world, this.traffic?.pedestrians ?? [], this.showFog, view);

    if (this.lastSignalDrawMs < 0 || now - this.lastSignalDrawMs >= 120) {
      this.lastSignalDrawMs = now;
      this.traffic?.refreshRoadControls?.();
      this.signalLayer.draw(this.world, this.traffic, this.showFog, range, (tx, ty, x, y) =>
        this.pedestrianLayer.maskFor(tx, ty, x, y),
      );
      if (this.disasters) this.incidentLayer.draw(this.world, this.disasters, range);
    }

    if (this.macro)
      this.alertLayer.draw(
        this.world,
        this.macro,
        range,
        this.showAlerts && !this.metroMode,
        camera,
        now,
      );

    this.stats.visibleChunks = visible;
    this.stats.loadedMeshes = this.meshes.size;
    this.stats.foggedChunks = fogged;
    this.stats.visibleBuildings = buildingsShown;
    this.stats.visibleFacilities = facilitiesShown;
  }

  /**
   * 두 점 건설의 선택 범위를 바닥에 칠한다.
   *
   * 초록 = 지어진다 · 회색 = 이미 그렇게 되어 있어 그냥 지나간다 ·
   * 빨강 = 못 짓는다(그 자리만 비우고 나머지는 지어진다).
   * 옅은 노랑 안내선은 pos1 만 찍은 상태에서 "끝점을 여기까지 찍을 수 있다" 는 표시다.
   *
   * 매 프레임 1,000칸을 다시 그리면 태블릿이 버틸 수 없으므로, 그림이 실제로
   * 달라졌을 때만(key 비교) 다시 칠한다.
   */
  setPlacement(preview: PlacementPreview | null): void {
    const key = preview?.key ?? '';
    if (key === this.placementKey) return;
    this.placementKey = key;
    this.placement = preview;
    this.drawPlacement();
  }

  private drawPlacement(): void {
    const g = this.placementLayer;
    g.clear();
    const p = this.placement;
    if (!p) return;
    const px = Math.max(1, 1 / (this.lastZoom > 0 ? this.lastZoom : 1));

    for (const t of p.guide) {
      const poly = surfaceDiamond(this.world, t.tx, t.ty, tileToWorldX(t.tx, t.ty));
      g.poly(poly);
      g.fill({ color: 0xf1d185, alpha: 0.1 });
    }

    for (const t of p.tiles) {
      const color = t.state === 'build' ? 0x6fd3b8 : t.state === 'skip' ? 0xb9c6c2 : 0xe25f5f;
      const poly = surfaceDiamond(this.world, t.tx, t.ty, tileToWorldX(t.tx, t.ty));
      g.poly(poly);
      g.fill({ color, alpha: t.state === 'skip' ? 0.16 : 0.3 });
      g.poly(poly);
      g.stroke({ width: px, color, alpha: t.state === 'skip' ? 0.5 : 0.85 });
    }

    if (p.anchor) {
      const poly = surfaceDiamond(
        this.world,
        p.anchor.tx,
        p.anchor.ty,
        tileToWorldX(p.anchor.tx, p.anchor.ty),
      );
      g.poly(poly);
      g.stroke({ width: px * 2.5, color: 0xffd36e, alpha: 1 });
    }
  }

  /**
   * 시설 배치 미리보기. 시설 도구를 든 동안 커서 아래 footprint 를 반투명
   * 사각형으로 보여준다. 1x1·2x2·3x3 을 눈으로 못 보면 학생이 계속 실패한다.
   */
  setFacilityPreview(preview: FacilityPreview | null): void {
    const a = this.preview;
    if (!a && !preview) return;
    if (
      a &&
      preview &&
      a.tx === preview.tx &&
      a.ty === preview.ty &&
      a.kind === preview.kind &&
      a.ok === preview.ok
    ) {
      return;
    }
    this.preview = preview;
    this.drawPreview();
  }

  private drawPreview(): void {
    const g = this.previewLayer;
    g.clear();
    const p = this.preview;
    if (!p) return;
    const span = FACILITY_SPECS[p.kind]?.span ?? 1;
    const color = p.ok ? 0x6fd3b8 : 0xe25f5f;
    const h = this.world.sampleHeight(p.tx, p.ty);

    for (let dy = 0; dy < span; dy++) {
      for (let dx = 0; dx < span; dx++) {
        const x = tileToWorldX(p.tx + dx, p.ty + dy);
        const y = tileToWorldY(p.tx + dx, p.ty + dy, h);
        const diamond = [x, y - TILE_HH, x + TILE_HW, y, x, y + TILE_HH, x - TILE_HW, y];
        g.poly(diamond);
        g.fill({ color, alpha: 0.26 });
        g.poly(diamond);
        g.stroke({ width: Math.max(1, 1 / this.lastZoom), color, alpha: 0.9 });
      }
    }
  }

  /**
   * 신호등을 **교차로 영역마다 한 벌**, 진입로마다 한 등씩 그린다.
   *
   * 예전에는 "이웃 도로가 3개 이상인 타일" 마다 두 칸짜리 사각형을 찍었다.
   * 그래서 폭 2타일 도로를 깔면 도로 전체에 신호등이 깔려 보였다. 지금은
   * 진짜 교차로에만, 그것도 차가 들어오는 방향 쪽에 등이 하나씩 붙는다.
   */

  private ensureMesh(key: string, cx: number, cy: number): ChunkMesh {
    let mesh = this.meshes.get(key);
    const chunk = this.world.getChunk(cx, cy);
    if (mesh && (mesh.needsRebuild(chunk) || this.geomDirty.has(key))) {
      this.dropMesh(key);
      mesh = undefined;
    }
    this.geomDirty.delete(key);
    if (!mesh) {
      mesh = new ChunkMesh(chunk, this.atlas, this.resolveTop, this.slope);
      mesh.mesh.zIndex = cx + cy;
      this.meshes.set(key, mesh);
    } else {
      mesh.syncIfStale(chunk);
    }
    return mesh;
  }

  private dropMesh(key: string): void {
    const mesh = this.meshes.get(key);
    if (mesh) {
      mesh.destroy();
      this.meshes.delete(key);
    }
    this.structures.drop(key);
  }

  private ensureFog(key: string, cx: number, cy: number): void {
    if (this.fog.has(key)) return;
    const g = new Graphics();
    g.poly(chunkDiamond(cx, cy));
    g.fill({ color: 0x0b1116, alpha: 0.94 });
    g.poly(chunkDiamond(cx, cy));
    g.stroke({ width: 2, color: 0x16222b, alpha: 0.9 });
    this.fog.set(key, g);
    this.fogLayer.addChild(g);
  }

  private dropFog(key: string): void {
    const g = this.fog.get(key);
    if (!g) return;
    this.fogLayer.removeChild(g);
    g.destroy();
    this.fog.delete(key);
  }

  /** 화면 밖 청크를 오래된 순으로 버린다. */
  private evict(now: number, range: { cx0: number; cy0: number; cx1: number; cy1: number }): void {
    if (this.meshes.size <= CHUNK_MESH_BUDGET) return;
    const stale = [...this.meshes.entries()]
      .filter(([, m]) => m.lastUsed !== now)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);

    let over = this.meshes.size - CHUNK_MESH_BUDGET;
    for (const [key, mesh] of stale) {
      if (over <= 0) break;
      mesh.destroy();
      this.meshes.delete(key);
      this.structures.drop(key);
      over--;
    }

    for (const key of [...this.fog.keys()]) {
      const [cx, cy] = key.split(',').map(Number);
      if (cx < range.cx0 - 1 || cx > range.cx1 + 1 || cy < range.cy0 - 1 || cy > range.cy1 + 1) {
        this.dropFog(key);
      }
    }
  }

  private drawGrid(
    range: { cx0: number; cy0: number; cx1: number; cy1: number },
    zoom: number,
  ): void {
    const g = this.gridLayer;
    g.clear();
    const px = 1 / zoom; // 줌과 무관하게 화면에서 1px 두께

    if (this.showGrid) {
      for (let cy = range.cy0; cy <= range.cy1; cy++) {
        for (let cx = range.cx0; cx <= range.cx1; cx++) {
          g.poly(chunkDiamond(cx, cy));
        }
      }
      g.stroke({ width: px, color: 0xffffff, alpha: 0.14 });
    }

    // 내 도시의 땅은 항상 표시한다. 테두리는 **지면 높이를 따라** 그린다. 예전에는 네
    // 꼭짓점만 이은 고도 0 마름모라, 언덕 위의 실제 경계보다 아래(화면상)에 선이 떴다.
    const b = this.world;
    const t = this.territory;
    if (!t) {
      const t0x = b.baseCx * CHUNK_SIZE;
      const t0y = b.baseCy * CHUNK_SIZE;
      const t1x = t0x + BASE_CHUNK_SPAN * CHUNK_SIZE - 1;
      const t1y = t0y + BASE_CHUNK_SPAN * CHUNK_SIZE - 1;
      if (this.baseBorderKey !== `${t0x},${t0y},${b.walkRevision}`) {
        this.baseBorderKey = `${t0x},${t0y},${b.walkRevision}`;
        this.baseBorder = baseBorderPath(b, t0x, t0y, t1x, t1y);
      }
      g.poly(this.baseBorder, true);
      g.stroke({ width: px * 2, color: 0x6fd3b8, alpha: 0.75 });
      return;
    }
    const moving = t.moving;
    const key = `${t.revision},${b.walkRevision},${moving ? 1 : 0}`;
    if (this.baseBorderKey !== key) {
      this.baseBorderKey = key;
      this.borders = territoryBorders(b, t);
    }
    // 영토 경계: 청록. 끊긴 청크: 빨강(10분 뒤 잃음). 수도: 금색.
    for (const line of this.borders.owned) g.poly(line, false);
    g.stroke({ width: px * 2, color: 0x6fd3b8, alpha: 0.8 });
    if (this.borders.cut.length) {
      for (const line of this.borders.cut) g.poly(line, true);
      g.stroke({ width: px * 2, color: 0xe2574c, alpha: 0.85 });
    }
    g.poly(this.borders.capital, true);
    g.stroke({ width: px * 3, color: 0xf2cf7a, alpha: 0.9 });
    if (this.borders.move.length) {
      // 옮기는 중인 새 수도 자리: 금색 굵은 테두리가 천천히 깜빡인다.
      const pulse = 0.55 + 0.4 * Math.sin(performance.now() / 300);
      g.poly(this.borders.move, true);
      g.stroke({ width: px * 4, color: 0xf2cf7a, alpha: pulse });
    }
    // 수도 옮길 자리 고르는 중: 고른 자리를 초록(가능)·빨강(불가) 굵은 테두리로.
    if (this.capitalPreview) {
      const r = this.capitalPreview.rect;
      const path = baseBorderPath(
        b,
        r.cx * CHUNK_SIZE,
        r.cy * CHUNK_SIZE,
        (r.cx + r.span) * CHUNK_SIZE - 1,
        (r.cy + r.span) * CHUNK_SIZE - 1,
      );
      const color = this.capitalPreview.ok ? 0x7be08a : 0xe2574c;
      g.poly(path, true);
      g.fill({ color, alpha: 0.12 });
      g.poly(path, true);
      g.stroke({ width: px * 4, color, alpha: 0.95 });
    }
  }

  /** 수도 옮길 자리 미리보기(고르는 동안만). */
  private capitalPreview: { rect: { cx: number; cy: number; span: number }; ok: boolean } | null =
    null;
  setCapitalPreview(
    p: { rect: { cx: number; cy: number; span: number }; ok: boolean } | null,
  ): void {
    this.capitalPreview = p;
    this.gridDirty = true;
  }
  private gridDirty = false;
  private lastGridAt = 0;

  private drawCursor(): void {
    const g = this.cursorLayer;
    g.clear();
    const t = this.cursorTile;
    if (!t) return;
    const x = tileToWorldX(t.tx, t.ty);
    // 커서도 지면 평면을 따른다. 비탈 도로 위에서 평평한 마름모를 그리면
    // 노면과 어긋나 보인다.
    const diamond = surfaceDiamond(this.world, t.tx, t.ty, x);
    g.poly(diamond);
    g.fill({ color: 0x6fd3b8, alpha: 0.18 });
    g.poly(diamond);
    g.stroke({ width: Math.max(1, 1 / this.lastZoom), color: 0x9df0da, alpha: 0.95 });
  }

  /** 시설 찾기에서 선택한 한 곳을 도트풍 핀과 맥동 링으로 강조한다. */
  private drawFacilityFocus(now: number): void {
    const g = this.facilityFocusLayer;
    g.clear();
    const f = this.facilityFocus;
    if (!f) return;
    const end = f.span - 1;
    const h = this.world.sampleHeight(f.tx, f.ty);
    const x = tileToWorldX(f.tx + end / 2, f.ty + end / 2);
    const y = tileToWorldY(f.tx + end / 2, f.ty + end / 2, h);
    const left = tileToWorldX(f.tx, f.ty),
      top = tileToWorldY(f.tx, f.ty, h) - TILE_HH,
      right = tileToWorldX(f.tx + end, f.ty) + TILE_HW,
      bottom = tileToWorldY(f.tx + end, f.ty + end, h) + TILE_HH,
      points = [
        left,
        top,
        right,
        tileToWorldY(f.tx + end, f.ty, h),
        tileToWorldX(f.tx + end, f.ty + end),
        bottom,
        tileToWorldX(f.tx, f.ty + end) - TILE_HW,
        tileToWorldY(f.tx, f.ty + end, h),
      ];
    const zoom = this.lastZoom > 0 ? this.lastZoom : 1;
    const px = Math.max(1, 1 / zoom);
    // 어두운 외곽선을 먼저 깔아 어떤 지형 색 위에서도 읽히게 한다.
    g.poly(points).stroke({ color: 0x17282c, width: px * 5, alpha: 0.95 });
    g.poly(points).stroke({ color: 0xf1d185, width: px * 2, alpha: 1 });

    const phase = Number.isFinite(now) ? (now % 1100) / 1100 : 0;
    const pulse = 1 + phase * 0.75;
    const radius = Math.max(TILE_HW * 0.55, TILE_HW * Math.min(3.2, 0.95 + f.span * 0.12)) * pulse;
    const alpha = 0.78 - phase * 0.38;
    g.circle(x, y - TILE_HH * Math.max(1.5, f.span * 0.35), radius).stroke({
      color: 0xffd36e,
      width: px * 2,
      alpha,
    });
    const pinY = y - TILE_HH * Math.max(2.2, f.span * 0.62);
    g.moveTo(x, y - TILE_HH * 0.5)
      .lineTo(x, pinY + TILE_HH * 0.2)
      .stroke({
        color: 0xffd36e,
        width: px * 2,
        alpha: 0.9,
      });
    g.circle(x, pinY, Math.max(4, TILE_HW * 0.18)).fill({ color: 0x17282c, alpha: 0.96 });
    g.circle(x, pinY, Math.max(2, TILE_HW * 0.1)).fill({ color: 0xffd36e, alpha: 1 });
  }

  /** 프레임 끝에서 UV 변경분을 GPU 로 올린다. */
  flush(): void {
    for (const mesh of this.meshes.values()) mesh.flush();
  }
}

/**
 * 타일 윗면 마름모의 화면 좌표. 경사 도로면 네 꼭짓점이 지면 평면을 따라 기운다.
 * chunkMesh 의 정점 계산과 같은 식을 쓴다 — 두 곳이 갈라지면 커서만 어긋난다.
 */
function surfaceDiamond(world: World, tx: number, ty: number, x: number): number[] {
  const s = surfaceAt(world, tx, ty);
  const y = tileToWorldY(tx, ty, s.zc);
  const dx = (s.dzx * HEIGHT_UNIT) / 2;
  const dy = (s.dzy * HEIGHT_UNIT) / 2;
  return [
    x,
    y - TILE_HH + dx + dy,
    x + TILE_HW,
    y - dx + dy,
    x,
    y + TILE_HH - dx - dy,
    x - TILE_HW,
    y + dx - dy,
  ];
}

/**
 * 기본 영역 바깥 테두리를 칸마다 그 칸의 높이로 잇는다.
 * 네 변을 시계 방향으로 돈다: 위(-ty) → 오른쪽(+tx) → 아래(+ty) → 왼쪽(-tx).
 */
function baseBorderPath(
  world: World,
  t0x: number,
  t0y: number,
  t1x: number,
  t1y: number,
): number[] {
  const out: number[] = [];
  const corner = (tx: number, ty: number, dx: number, dy: number) => {
    const h = world.sampleHeight(tx, ty);
    out.push(tileToWorldX(tx, ty) + dx * TILE_HW, tileToWorldY(tx, ty, h) + dy * TILE_HH);
  };
  for (let tx = t0x; tx <= t1x; tx++) {
    corner(tx, t0y, 0, -1); // 위 꼭짓점
    corner(tx, t0y, 1, 0); // 오른쪽 꼭짓점
  }
  for (let ty = t0y; ty <= t1y; ty++) {
    corner(t1x, ty, 1, 0);
    corner(t1x, ty, 0, 1); // 아래 꼭짓점
  }
  for (let tx = t1x; tx >= t0x; tx--) {
    corner(tx, t1y, 0, 1);
    corner(tx, t1y, -1, 0); // 왼쪽 꼭짓점
  }
  for (let ty = t1y; ty >= t0y; ty--) {
    corner(t0x, ty, -1, 0);
    corner(t0x, ty, 0, -1);
  }
  return dedupePath(out, true);
}

/** 영토 경계(바깥 청크와 맞닿은 변만), 끊긴 청크, 수도, 이전 중인 새 수도. */
function territoryBorders(
  world: World,
  t: TerritorySystem,
): { owned: number[][]; cut: number[][]; capital: number[]; move: number[] } {
  const owned: number[][] = [];
  const cut: number[][] = [];
  const point = (out: number[], tx: number, ty: number, dx: number, dy: number) => {
    const h = world.sampleHeight(tx, ty);
    out.push(tileToWorldX(tx, ty) + dx * TILE_HW, tileToWorldY(tx, ty, h) + dy * TILE_HH);
  };
  for (const key of t.ownedKeys()) {
    const { cx, cy } = parseChunkKey(key);
    const t0x = cx * CHUNK_SIZE;
    const t0y = cy * CHUNK_SIZE;
    const t1x = t0x + CHUNK_SIZE - 1;
    const t1y = t0y + CHUNK_SIZE - 1;
    if (t.isCut(cx, cy)) cut.push(baseBorderPath(world, t0x, t0y, t1x, t1y));
    if (!t.isOwned(cx, cy - 1)) {
      const line: number[] = [];
      for (let tx = t0x; tx <= t1x; tx++) {
        point(line, tx, t0y, 0, -1);
        point(line, tx, t0y, 1, 0);
      }
      owned.push(dedupePath(line, false));
    }
    if (!t.isOwned(cx + 1, cy)) {
      const line: number[] = [];
      for (let ty = t0y; ty <= t1y; ty++) {
        point(line, t1x, ty, 1, 0);
        point(line, t1x, ty, 0, 1);
      }
      owned.push(dedupePath(line, false));
    }
    if (!t.isOwned(cx, cy + 1)) {
      const line: number[] = [];
      for (let tx = t1x; tx >= t0x; tx--) {
        point(line, tx, t1y, 0, 1);
        point(line, tx, t1y, -1, 0);
      }
      owned.push(dedupePath(line, false));
    }
    if (!t.isOwned(cx - 1, cy)) {
      const line: number[] = [];
      for (let ty = t1y; ty >= t0y; ty--) {
        point(line, t0x, ty, -1, 0);
        point(line, t0x, ty, 0, -1);
      }
      owned.push(dedupePath(line, false));
    }
  }
  const rectPath = (r: { cx: number; cy: number; span: number }) =>
    baseBorderPath(
      world,
      r.cx * CHUNK_SIZE,
      r.cy * CHUNK_SIZE,
      (r.cx + r.span) * CHUNK_SIZE - 1,
      (r.cy + r.span) * CHUNK_SIZE - 1,
    );
  const moving = t.moving;
  return {
    owned,
    cut,
    capital: rectPath(t.capitalRect()),
    move: moving ? rectPath(moving.to) : [],
  };
}
