import { Texture } from 'pixi.js';
import {
  ATLAS_CELL_H,
  ATLAS_CELL_W,
  ATLAS_COLUMNS,
  ATLAS_PAD,
  MAX_HEIGHT,
  TILE_H,
  TILE_HH,
  TILE_HW,
  TILE_W,
  WALL_ART,
} from '../core/constants';
import { Terrain, TERRAIN_COLORS, TERRAIN_COUNT } from '../world/terrain';

export const ATLAS_URL = 'sprites/terrain.png';

/**
 * 절벽 옆면 셀. 지형 셀 뒤에 이어 붙는다.
 * left  = 왼쪽 아래를 향한 면(+ty 방향), right = 오른쪽 아래를 향한 면(+tx 방향).
 * 그림은 셀 안쪽 32x32 안의 평행사변형이다.
 */
export const WallCell = {
  SoilLeft: TERRAIN_COUNT,
  SoilRight: TERRAIN_COUNT + 1,
  RockLeft: TERRAIN_COUNT + 2,
  RockRight: TERRAIN_COUNT + 3,
  /** 다리 옆면(상판 테두리 + 교각). 코드가 그린다. */
  BridgeLeft: TERRAIN_COUNT + 4,
  BridgeRight: TERRAIN_COUNT + 5,
} as const;

/**
 * 고도 음영 셀. 고도가 높을수록 밝게 덮는 반투명 다이아몬드다.
 * 이 셀들은 코드가 항상 자동 생성해서 아틀라스 뒤에 붙인다 — 그림 작업 대상이 아니다.
 * (나중에 영토 색, 오염 히트맵도 같은 방식으로 셀만 늘리면 된다)
 */
export const SHADE_BASE = ATLAS_COLUMNS * 2;
export const ATLAS_ART_ROWS = 2; // 사람이 그리는 행: 0=지형, 1=절벽
export const SHADE_CELL_COUNT = MAX_HEIGHT + 1;

/**
 * 2단계 셀. 도로·지구도 고도 음영과 똑같이 **코드가 그린다.**
 * terrain.png 가 아직 보류 상태라 그림을 기다리다 2단계가 멈추면 안 된다.
 *
 * 셀 번호는 저장되지 않는다(연결 마스크는 이웃에서 매번 계산한다). 나중에 진짜
 * 그림으로 교체하거나 순서를 바꿔도 이미 저장된 도시는 안 깨진다.
 *
 *    0 ~  7  지형      (사람이 그림, 행 0)
 *    8 ~ 11  절벽      (사람이 그림, 행 1)
 *   16 ~ 24  고도 음영 (코드)
 *   25 ~ 40  도로 16칸 (코드) — 연결 마스크 0~15 가 그대로 셀 번호
 *   41 ~ 46  지구 6칸  (코드) — (주거·상업·공업) x (도로 미접함·접함)
 *   47 ~ 48  시설 2칸  (코드) — 3.3단계. Build.Civic 칸의 윗면 (도로 미접함·접함)
 *   49 ~ 112 단차 테두리 64칸 (코드) — 이웃과의 높이 관계 마스크(EdgeBit)가 그대로 번호
 */
export const ROAD_CELL_BASE = SHADE_BASE + SHADE_CELL_COUNT;
export const ROAD_CELL_COUNT = 16;
export const ZONE_CELL_BASE = ROAD_CELL_BASE + ROAD_CELL_COUNT;
export const ZONE_CELL_COUNT = 6;
/** 3.3단계: 시설이 깔고 앉은 칸(Build.Civic)의 윗면. 회색 포장. */
export const CIVIC_CELL_BASE = ZONE_CELL_BASE + ZONE_CELL_COUNT;
export const CIVIC_CELL_COUNT = 2;
/**
 * 단차 테두리. 윗면 위에 한 장 더 덮는 반투명 셀이다(고도 음영과 같은 방식).
 *
 * 아이소메트릭에서 **앞쪽이 높아지는 단차는 절벽 면이 카메라 반대쪽을 향해서
 * 보이지 않는다.** 높은 칸이 낮은 칸을 그냥 16px 덮을 뿐이라, 화면에서는 같은
 * 색 풀밭이 살짝 어긋난 것으로만 읽혔다. 그래서 칸마다 이웃과의 높이 관계를
 * 6비트로 묶어 테두리를 그린다.
 *
 *   뒤쪽 이웃이 더 낮다 → 내 뒤쪽 변에 어두운 윤곽 + 밝은 턱 (보이지 않는 절벽 대신)
 *   뒤쪽 이웃이 더 높다 → 내 뒤쪽 변에 그림자 (이웃의 절벽이 내 땅에 닿는 자리)
 *   앞쪽 이웃이 더 낮다 → 내 앞쪽 변에 밝은 턱 (절벽 윗모서리를 윗면과 떼어 놓는다)
 */
export const EdgeBit = {
  /** +tx (오른쪽 아래) 이웃이 낮다 */
  FrontXLower: 1,
  /** +ty (왼쪽 아래) 이웃이 낮다 */
  FrontYLower: 2,
  /** -tx (왼쪽 위) 이웃이 낮다 */
  BackXLower: 4,
  /** -ty (오른쪽 위) 이웃이 낮다 */
  BackYLower: 8,
  /** -tx 이웃이 높다 */
  BackXHigher: 16,
  /** -ty 이웃이 높다 */
  BackYHigher: 32,
} as const;
export const EDGE_CELL_BASE = CIVIC_CELL_BASE + CIVIC_CELL_COUNT;
export const EDGE_CELL_COUNT = 64;
export const ATLAS_CELL_COUNT = EDGE_CELL_BASE + EDGE_CELL_COUNT;

/** 단차 테두리 셀. mask 가 0 이면 쓰지 않는다(사각형을 만들지 않는다). */
export function edgeCell(mask: number): number {
  return EDGE_CELL_BASE + (mask & 63);
}

/** 고도 h 에 해당하는 음영 셀. 0 이면 음영 자체가 없다. */
export function shadeCellFor(height: number): number {
  return SHADE_BASE + Math.min(MAX_HEIGHT, height);
}

/** 지구 셀. zone 은 0=주거, 1=상업, 2=공업. */
export function zoneCell(zone: number, hasRoad: boolean): number {
  return ZONE_CELL_BASE + zone * 2 + (hasRoad ? 1 : 0);
}

/**
 * 시설 지면 셀. 지구와 같은 규칙으로 도로 접함 여부에 따라 두 칸이다.
 *
 * 시설은 도로에 닿아야만 놓을 수 있지만(소공원 제외), 학생이 나중에 옆 도로를
 * 헐면 "죽은 시설" 이 된다. 그때 지면이 어두워지므로 화면에서도 바로 읽힌다.
 */
export function civicCell(hasRoad: boolean): number {
  return CIVIC_CELL_BASE + (hasRoad ? 1 : 0);
}

/** 지구 색. HUD 범례도 같은 값을 쓴다. */
export const ZONE_COLORS: readonly string[] = ['#3f8f4f', '#2f6fa8', '#a8862f'];
export const ZONE_LABELS: readonly string[] = ['주거', '상업', '공업'];

export interface TileAtlas {
  texture: Texture;
  columns: number;
  /** 진짜 그림이 아직 없어서 코드로 만든 것인지 */
  placeholder: boolean;
  /** 지형 셀 index 의 UV 사각형 (u0, v0, u1, v1) — 안쪽 64x32 */
  uv(index: number): [number, number, number, number];
  /** 절벽 셀 index 의 UV 사각형 — 안쪽 32x32 */
  uvWall(index: number): [number, number, number, number];
}

/**
 * public/sprites/terrain.png 가 있으면 그걸 쓰고, 없으면 코드로 그린다.
 * GPT 가 그림을 넣기 전에도 게임이 돌아가야 하므로 폴백이 필요하다.
 */
export async function loadTileAtlas(): Promise<TileAtlas> {
  const art = await loadImage(ATLAS_URL);
  const placeholder = art === null;
  const source = art ?? buildPlaceholderCanvas();

  // 그림(지형·절벽) 뒤에 고도 음영 셀을 코드로 덧붙여 하나의 텍스처로 만든다.
  // 한 장으로 합쳐야 청크당 드로우콜이 1로 유지된다.
  const rows = Math.ceil(ATLAS_CELL_COUNT / ATLAS_COLUMNS);
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLUMNS * ATLAS_CELL_W;
  canvas.height = rows * ATLAS_CELL_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D 캔버스를 만들 수 없습니다');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 0, 0);
  normalizeTerrainTops(ctx);
  shadeWallCells(ctx);
  drawBridgeWallCells(ctx);
  drawIsometricTerrainDetails(ctx);
  drawTerrainGrid(ctx);
  drawShadeCells(ctx);
  drawRoadCells(ctx);
  drawZoneCells(ctx);
  drawCivicCells(ctx);
  drawEdgeCells(ctx);

  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  texture.source.autoGenerateMipmaps = false;

  const width = texture.width;
  const height = texture.height;
  const columns = ATLAS_COLUMNS;

  return {
    texture,
    columns,
    placeholder,
    uv(index: number) {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const x = col * ATLAS_CELL_W + ATLAS_PAD;
      const y = row * ATLAS_CELL_H + ATLAS_PAD;
      return [x / width, y / height, (x + TILE_W) / width, (y + TILE_H) / height];
    },
    uvWall(index: number) {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const x = col * ATLAS_CELL_W + ATLAS_PAD;
      const y = row * ATLAS_CELL_H + ATLAS_PAD;
      return [x / width, y / height, (x + WALL_ART) / width, (y + WALL_ART) / height];
    },
  };
}

/** 파일이 없으면 null. 그림 없이도 게임이 돌아가야 한다. */
async function loadImage(url: string): Promise<HTMLImageElement | null> {
  try {
    const head = await fetch(url, { method: 'HEAD' });
    if (!head.ok || !(head.headers.get('content-type') ?? '').startsWith('image')) {
      return null;
    }
  } catch {
    return null;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * 고도 음영: 높을수록 밝다. 고도 0 은 아예 그리지 않으므로 비워 둔다.
 *
 * 예전 값(단계당 3.8%)은 이웃 두 칸을 나란히 놓아도 눈으로 구분이 안 됐다.
 * 단계당 6.5% 로 올리고, 산꼭대기가 하얗게 뜨지 않도록 0.42 에서 자른다.
 */
const SHADE_PER_LEVEL = 0.065;
const SHADE_MAX = 0.42;
function drawShadeCells(ctx: CanvasRenderingContext2D): void {
  for (let h = 1; h <= MAX_HEIGHT; h++) {
    const { ox, oy } = cellOrigin(SHADE_BASE + h);
    const alpha = Math.min(SHADE_MAX, SHADE_PER_LEVEL * h);
    ctx.fillStyle = `rgba(255, 246, 214, ${alpha.toFixed(3)})`;
    fillDiamondRows(ctx, ox, oy);
  }
}

/* ---------------------------------------------------------------- *
 * 단차 구분
 * ---------------------------------------------------------------- */

/**
 * 메시가 정확히 맞물리는 다이아몬드의 y 행 가로 범위 [left, right] (양 끝 포함).
 * clearOutsideDiamond 와 같은 모양이다. 이 모양끼리는 이웃 타일과 틈 없이 맞물린다.
 */
function diamondRow(y: number): [number, number] {
  const inset = y < TILE_HH ? TILE_HW - y * 2 - 1 : (y - TILE_HH) * 2 + 1;
  return [inset, TILE_W - inset - 1];
}

function fillDiamondRows(ctx: CanvasRenderingContext2D, ox: number, oy: number): void {
  for (let y = 0; y < TILE_H; y++) {
    const [l, r] = diamondRow(y);
    ctx.fillRect(ox + l, oy + y, r - l + 1, 1);
  }
}

/**
 * 지형 윗면을 맞물리는 다이아몬드로 맞춘다.
 *
 * terrain.png 의 다이아몬드는 위·아래 한 줄씩, 좌우 1~2px 씩 작다. 그래서 칸과 칸
 * 사이로 검은 배경이 점선처럼 비쳤고, 그 점선이 평지에서는 격자처럼, 단차에서는
 * 어긋난 선처럼 보여 **진짜 단차와 그냥 격자를 구분할 수 없게** 만들었다.
 * 그림의 각 행 양 끝 색을 바깥으로 늘려 틈을 메운다(안쪽 그림은 그대로 둔다).
 */
function normalizeTerrainTops(ctx: CanvasRenderingContext2D): void {
  for (let terrain = 0; terrain < TERRAIN_COUNT; terrain++) {
    const { ox, oy } = cellOrigin(terrain);
    const img = ctx.getImageData(ox, oy, TILE_W, TILE_H);
    const d = img.data;
    const opaque = (x: number, y: number): boolean => d[(y * TILE_W + x) * 4 + 3] >= 128;
    const rowHasArt = (y: number): boolean => {
      for (let x = 0; x < TILE_W; x++) if (opaque(x, y)) return true;
      return false;
    };
    const out = new Uint8ClampedArray(d.length);
    for (let y = 0; y < TILE_H; y++) {
      // 그림이 비어 있는 맨 위·아래 행은 가장 가까운 행의 색을 빌린다.
      let sy = y;
      for (let k = 0; k < TILE_H && !rowHasArt(sy); k++) sy = y < TILE_HH ? sy + 1 : sy - 1;
      if (!rowHasArt(sy)) continue;
      let first = 0;
      while (!opaque(first, sy)) first++;
      let last = TILE_W - 1;
      while (!opaque(last, sy)) last--;
      const [l, r] = diamondRow(y);
      for (let x = l; x <= r; x++) {
        const src = sy === y && opaque(x, y) ? x : x < first ? first : x > last ? last : x;
        const from = (sy * TILE_W + (opaque(src, sy) ? src : first)) * 4;
        const to = (y * TILE_W + x) * 4;
        out[to] = d[from];
        out[to + 1] = d[from + 1];
        out[to + 2] = d[from + 2];
        out[to + 3] = 255;
      }
    }
    img.data.set(out);
    ctx.clearRect(ox, oy, TILE_W, TILE_H);
    ctx.putImageData(img, ox, oy);
  }
}

/**
 * 절벽 두 면의 밝기를 다르게 한다.
 *
 * terrain.png 의 왼쪽·오른쪽 절벽은 거의 같은 색이라 옆면이 하나의 띠로 보였다.
 * 면마다 밝기가 달라야 입체로 읽힌다. 빛은 오른쪽 위에서 온다고 보고 왼쪽 아래를
 * 향한 면을 더 어둡게, 두 면 모두 아래로 갈수록 조금 더 어둡게 한다.
 */
function shadeWallCells(ctx: CanvasRenderingContext2D): void {
  const faces: Array<[number, number]> = [
    [WallCell.SoilLeft, 0.34],
    [WallCell.RockLeft, 0.34],
    [WallCell.SoilRight, 0.1],
    [WallCell.RockRight, 0.1],
  ];
  for (const [index, dark] of faces) {
    const { ox, oy } = cellOrigin(index);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, WALL_ART, WALL_ART);
    ctx.clip();
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = `rgba(28, 18, 8, ${dark})`;
    ctx.fillRect(ox, oy, WALL_ART, WALL_ART);
    const fade = ctx.createLinearGradient(ox, oy, ox, oy + WALL_ART);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = fade;
    ctx.fillRect(ox, oy, WALL_ART, WALL_ART);
    ctx.restore();
  }
}

/**
 * 변 하나를 따라 안쪽으로 띠를 칠한다. colors[j] 가 변에서 j 번째 줄의 색이다.
 * 2:1 투영이라 세로 1줄 = 가로 2px 이므로 행마다 2px 씩 끊어 칠한다.
 *   direction 0 (+tx) 오른쪽 아래 변, 1 (+ty) 왼쪽 아래 변,
 *             2 (-tx) 왼쪽 위 변,     3 (-ty) 오른쪽 위 변
 */
function paintEdgeBand(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  direction: number,
  colors: readonly string[],
): void {
  const upper = direction === 2 || direction === 3;
  const leftSide = direction === 1 || direction === 2;
  const y0 = upper ? 0 : TILE_HH;
  const y1 = upper ? TILE_HH : TILE_H;
  for (let y = y0; y < y1; y++) {
    const [l, r] = diamondRow(y);
    for (let j = 0; j < colors.length; j++) {
      const x = leftSide ? l + j * 2 : r - j * 2 - 1;
      if (x < l || x + 1 > r) break;
      ctx.fillStyle = colors[j];
      ctx.fillRect(ox + x, oy + y, 2, 1);
    }
  }
}

/**
 * 평지 격자. 지형 윗면의 뒤쪽 두 변에 아주 옅은 선 한 줄.
 * 틈을 메우면서 사라진 격자 감각을 되살리되, 단차 테두리보다 훨씬 약하게 둔다.
 */
function drawTerrainGrid(ctx: CanvasRenderingContext2D): void {
  const line = ['rgba(0, 0, 0, 0.09)'];
  for (let terrain = 0; terrain < TERRAIN_COUNT; terrain++) {
    if (terrain === Terrain.WaterDeep || terrain === Terrain.WaterShallow) continue;
    const { ox, oy } = cellOrigin(terrain);
    paintEdgeBand(ctx, ox, oy, 2, line);
    paintEdgeBand(ctx, ox, oy, 3, line);
  }
}

/** 뒤쪽 이웃이 낮을 때: 바깥 두 줄 어두운 윤곽, 안쪽 두 줄 밝은 턱. */
const RIM_COLORS = [
  'rgba(20, 26, 14, 0.78)',
  'rgba(20, 26, 14, 0.32)',
  'rgba(255, 250, 220, 0.6)',
  'rgba(255, 250, 220, 0.26)',
];
/** 뒤쪽 이웃이 높을 때: 그 절벽 발치에 지는 그림자. */
const SHADOW_COLORS = [
  'rgba(10, 14, 8, 0.34)',
  'rgba(10, 14, 8, 0.24)',
  'rgba(10, 14, 8, 0.15)',
  'rgba(10, 14, 8, 0.07)',
];
/** 앞쪽 이웃이 낮을 때: 절벽 윗모서리의 밝은 턱. */
const LIP_COLORS = ['rgba(255, 250, 220, 0.5)', 'rgba(255, 250, 220, 0.18)'];

function drawEdgeCells(ctx: CanvasRenderingContext2D): void {
  for (let mask = 1; mask < EDGE_CELL_COUNT; mask++) {
    const { ox, oy } = cellOrigin(edgeCell(mask));
    // 그림자를 먼저, 윤곽과 턱을 나중에 그려야 모서리에서 선이 묻히지 않는다.
    if (mask & EdgeBit.BackXHigher) paintEdgeBand(ctx, ox, oy, 2, SHADOW_COLORS);
    if (mask & EdgeBit.BackYHigher) paintEdgeBand(ctx, ox, oy, 3, SHADOW_COLORS);
    if (mask & EdgeBit.FrontXLower) paintEdgeBand(ctx, ox, oy, 0, LIP_COLORS);
    if (mask & EdgeBit.FrontYLower) paintEdgeBand(ctx, ox, oy, 1, LIP_COLORS);
    if (mask & EdgeBit.BackXLower) paintEdgeBand(ctx, ox, oy, 2, RIM_COLORS);
    if (mask & EdgeBit.BackYLower) paintEdgeBand(ctx, ox, oy, 3, RIM_COLORS);
  }
}

/** 셀 index 의 그림 영역 왼쪽 위 좌표. */
function cellOrigin(index: number): { ox: number; oy: number } {
  return {
    ox: (index % ATLAS_COLUMNS) * ATLAS_CELL_W + ATLAS_PAD,
    oy: Math.floor(index / ATLAS_COLUMNS) * ATLAS_CELL_H + ATLAS_PAD,
  };
}

/**
 * 2:1 아이소메트릭 표면 결.
 *
 * 화면 축 기준 정사각형 픽셀 블록을 반복하면 타일이 체크무늬처럼 보인다.
 * 이 함수는 원본 지형색과 다이아몬드 외곽을 그대로 두고, 가로 2px : 세로 1px인
 * 두 아이소 축을 따라가는 짧고 낮은 대비의 결만 더한다.
 */
function drawIsometricTerrainDetails(ctx: CanvasRenderingContext2D): void {
  for (let terrain = 0; terrain < TERRAIN_COUNT; terrain++) {
    const { ox, oy } = cellOrigin(terrain);
    ctx.save();
    diamondPath(ctx, ox, oy);
    ctx.clip();

    switch (terrain) {
      case Terrain.WaterDeep:
        drawIsoSegment(ctx, ox + 18, oy + 9, 6, 1, 'rgba(190,232,239,0.20)');
        drawIsoSegment(ctx, ox + 46, oy + 18, 5, -1, 'rgba(18,80,105,0.22)');
        break;
      case Terrain.WaterShallow:
        drawIsoSegment(ctx, ox + 20, oy + 10, 5, 1, 'rgba(229,247,236,0.24)');
        drawIsoSegment(ctx, ox + 48, oy + 19, 4, -1, 'rgba(35,111,125,0.20)');
        break;
      case Terrain.Sand:
        drawIsoDiamond(ctx, ox + 22, oy + 12, 'rgba(255,240,183,0.34)');
        drawIsoDiamond(ctx, ox + 43, oy + 19, 'rgba(142,112,64,0.22)');
        break;
      case Terrain.Grass:
        drawIsoTuft(ctx, ox + 24, oy + 15, 'rgba(51,112,56,0.28)');
        drawIsoSegment(ctx, ox + 38, oy + 20, 3, 1, 'rgba(190,211,102,0.18)');
        break;
      case Terrain.GrassDry:
        drawIsoTuft(ctx, ox + 23, oy + 14, 'rgba(111,119,47,0.25)');
        drawIsoSegment(ctx, ox + 43, oy + 20, 3, -1, 'rgba(231,218,119,0.20)');
        break;
      case Terrain.Dirt:
        drawIsoSegment(ctx, ox + 20, oy + 12, 4, 1, 'rgba(91,62,39,0.24)');
        drawIsoDiamond(ctx, ox + 43, oy + 20, 'rgba(224,187,126,0.20)');
        break;
      case Terrain.Rock:
        drawIsoSegment(ctx, ox + 20, oy + 11, 5, 1, 'rgba(213,211,196,0.24)');
        drawIsoSegment(ctx, ox + 44, oy + 15, 4, -1, 'rgba(61,67,69,0.28)');
        drawIsoSegment(ctx, ox + 34, oy + 21, 3, 1, 'rgba(61,67,69,0.20)');
        break;
      case Terrain.Forest:
        // 넓게 반복되는 기본 지형이라 한 타일에 작은 수관 결 두 개만 둔다.
        drawIsoTuft(ctx, ox + 23, oy + 14, 'rgba(31,91,47,0.22)');
        drawIsoTuft(ctx, ox + 43, oy + 20, 'rgba(143,181,83,0.16)');
        break;
    }

    ctx.restore();
  }
}

/** direction 1 = 오른쪽 아래, -1 = 왼쪽 아래. 한 스텝은 정확히 2:1이다. */
function drawIsoSegment(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  steps: number,
  direction: 1 | -1,
  color: string,
): void {
  ctx.fillStyle = color;
  for (let step = 0; step < steps; step++) {
    ctx.fillRect(x + direction * step * 2, y + step, 2, 1);
  }
}

/** 2:1 투영을 따르는 6x3 크기의 작은 지면 점. */
function drawIsoDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(cx - 1, cy - 1, 2, 1);
  ctx.fillRect(cx - 3, cy, 6, 1);
  ctx.fillRect(cx - 1, cy + 1, 2, 1);
}

/** 정사각형 십자 대신 두 아이소 축으로 벌어지는 V자형 풀잎. */
function drawIsoTuft(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(cx, cy - 2, 2, 1);
  ctx.fillRect(cx - 2, cy - 1, 2, 1);
  ctx.fillRect(cx + 2, cy - 1, 2, 1);
  ctx.fillRect(cx, cy, 2, 1);
}

/**
 * 다이아몬드 꼭짓점과 변의 중점.
 *
 *        T(32,0)
 *   L(0,16)   R(64,16)
 *        B(32,32)
 *
 * 방향 d 의 변과 중점(= 이웃 타일과 맞닿는 지점):
 *   0 (+tx, 오른쪽 아래) R->B, 중점 (48,24)
 *   1 (+ty, 왼쪽 아래)   B->L, 중점 (16,24)
 *   2 (-tx, 왼쪽 위)     L->T, 중점 (16,8)
 *   3 (-ty, 오른쪽 위)   T->R, 중점 (48,8)
 */
const EDGE_MID: ReadonlyArray<readonly [number, number]> = [
  [TILE_HW + TILE_W / 4, TILE_HH + TILE_H / 4],
  [TILE_W / 4, TILE_HH + TILE_H / 4],
  [TILE_W / 4, TILE_H / 4],
  [TILE_HW + TILE_W / 4, TILE_H / 4],
];

const EDGE_LINE: ReadonlyArray<readonly [number, number, number, number]> = [
  [TILE_W, TILE_HH, TILE_HW, TILE_H],
  [TILE_HW, TILE_H, 0, TILE_HH],
  [0, TILE_HH, TILE_HW, 0],
  [TILE_HW, 0, TILE_W, TILE_HH],
];

function drawPixelEdge(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  direction: number,
  dark: string,
  light: string,
): void {
  const e = EDGE_LINE[direction],
    sx = Math.sign(e[2] - e[0]),
    sy = Math.sign(e[3] - e[1]),
    inward: ReadonlyArray<readonly [number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    [ix, iy] = inward[direction];
  ctx.fillStyle = dark;
  for (let step = 0; step < 16; step++)
    ctx.fillRect(ox + e[0] + sx * step * 2, oy + e[1] + sy * step, 2, 2);
  ctx.fillStyle = light;
  for (let step = 0; step < 16; step++)
    ctx.fillRect(ox + e[0] + sx * step * 2 + ix, oy + e[1] + sy * step + iy, 2, 1);
}

/**
 * ChunkMesh draws every top as a rectangular quad. The sprite's transparent corners are
 * therefore part of the rendering contract, not spare pixels. Keep a hard 2:1 pixel edge
 * so adjacent tiles neither overlap as rectangles nor acquire antialiased seams.
 */
function clearOutsideDiamond(ctx: CanvasRenderingContext2D, ox: number, oy: number): void {
  for (let y = 0; y < TILE_H; y++) {
    const inset = y < TILE_HH ? TILE_HW - y * 2 - 1 : (y - TILE_HH) * 2 + 1;
    ctx.clearRect(ox, oy + y, inset, 1);
    ctx.clearRect(ox + TILE_W - inset, oy + y, inset, 1);
  }
}

function drawLaneArm(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  direction: number,
): void {
  const [mx, my] = EDGE_MID[direction],
    sx = Math.sign(mx - TILE_HW),
    sy = Math.sign(my - TILE_HH);
  ctx.fillStyle = '#d8c979';
  for (let step = 2; step <= 8; step++) {
    if ((step - 2) % 4 >= 2) continue;
    ctx.fillRect(ox + TILE_HW + sx * step * 2 - 1, oy + TILE_HH + sy * step, 3, 1);
  }
}

/** Road pixels are authored at 64x32; masks remain the existing saved connection contract. */
export function drawRoadCells(ctx: CanvasRenderingContext2D): void {
  for (let mask = 0; mask < ROAD_CELL_COUNT; mask++) {
    const { ox, oy } = cellOrigin(ROAD_CELL_BASE + mask);
    ctx.fillStyle = '#474d52';
    ctx.fillRect(ox, oy, TILE_W, TILE_H);
    ctx.fillStyle = '#3c4247';
    ctx.fillRect(ox, oy + TILE_HH, TILE_W, TILE_HH);
    // Fixed 2x1 aggregate marks avoid a perfectly flat slab without adding noise.
    ctx.fillStyle = '#555b60';
    for (const [x, y] of [
      [13, 12],
      [44, 21],
      [51, 10],
      [25, 26],
    ])
      ctx.fillRect(ox + x, oy + y, 2, 1);
    for (let d = 0; d < 4; d++) {
      if (mask & (1 << d)) drawLaneArm(ctx, ox, oy, d);
      else drawPixelEdge(ctx, ox, oy, d, '#5c6266', '#aeb3ae');
    }
    if (mask === 0) {
      ctx.fillStyle = '#d8c979';
      ctx.fillRect(ox + TILE_HW - 3, oy + TILE_HH - 1, 6, 2);
    } else if (bitCount(mask) >= 3) {
      ctx.fillStyle = '#343a3f';
      ctx.fillRect(ox + TILE_HW - 4, oy + TILE_HH - 2, 8, 4);
    }
    clearOutsideDiamond(ctx, ox, oy);
  }
}

function bitCount(value: number): number {
  let count = 0;
  for (; value; value >>= 1) count += value & 1;
  return count;
}

function drawInsetDiamond(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  color: string,
): void {
  const points = [
    [32, 4, 1, 1],
    [52, 14, -1, 1],
    [32, 27, -1, -1],
    [12, 17, 1, -1],
  ] as const;
  ctx.fillStyle = color;
  for (const [x, y, sx, sy] of points)
    for (let step = 0; step < 10; step++)
      ctx.fillRect(ox + x + sx * step * 2, oy + y + sy * step, 2, 1);
}

function drawZoneGlyph(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  zone: number,
  color: string,
  detailColor: string,
): void {
  ctx.fillStyle = color;
  if (zone === 0) {
    ctx.fillRect(ox + 27, oy + 14, 10, 6);
    ctx.fillRect(ox + 29, oy + 12, 6, 2);
    ctx.fillRect(ox + 31, oy + 18, 2, 2);
  } else if (zone === 1) {
    ctx.fillRect(ox + 26, oy + 13, 12, 7);
    ctx.fillStyle = detailColor;
    for (let x = 27; x < 38; x += 3) ctx.fillRect(ox + x, oy + 14, 2, 2);
    ctx.fillStyle = color;
    ctx.fillRect(ox + 25, oy + 12, 14, 2);
  } else {
    ctx.fillRect(ox + 26, oy + 15, 13, 5);
    ctx.fillRect(ox + 28, oy + 12, 3, 4);
    ctx.fillRect(ox + 34, oy + 10, 3, 6);
    ctx.fillRect(ox + 38, oy + 13, 2, 3);
  }
}

/**
 * 지구 6칸. (주거·상업·공업) x (도로 미접함·접함).
 *
 * 도로에 접하지 않은 지구는 어둡게 그린다. 3단계에서 "도로에 접한 지구만 개발"
 * 규칙이 붙을 자리라, 학생이 지금부터 그 차이를 눈으로 알 수 있어야 한다.
 */
export function drawZoneCells(ctx: CanvasRenderingContext2D): void {
  const light = ['#57935b', '#477ca2', '#a18442'],
    dark = ['#396c40', '#315c7a', '#75602f'],
    connected = ['#75a574', '#6b96b3', '#b19a61'],
    disconnected = ['#2f5735', '#294c63', '#604f29'];
  for (let zone = 0; zone < ZONE_COLORS.length; zone++) {
    for (let r = 0; r < 2; r++) {
      const hasRoad = r === 1;
      const { ox, oy } = cellOrigin(zoneCell(zone, hasRoad));

      ctx.fillStyle = light[zone];
      ctx.fillRect(ox, oy, TILE_W, TILE_H);
      ctx.fillStyle = dark[zone];
      ctx.fillRect(ox, oy + TILE_HH, TILE_W, TILE_HH);
      // Four short ticks carry access state without repeating a bright full-tile outline.
      ctx.fillStyle = hasRoad ? connected[zone] : disconnected[zone];
      for (const [x, y] of [
        [30, 4],
        [48, 15],
        [30, 26],
        [14, 15],
      ])
        ctx.fillRect(ox + x, oy + y, 4, 2);
      drawZoneGlyph(ctx, ox, oy, zone, connected[zone], dark[zone]);
      clearOutsideDiamond(ctx, ox, oy);
    }
  }
}

/**
 * 시설 지면 2칸. 지구처럼 색으로 용도를 말하지 않고 **회색 포장** 하나로 끝낸다.
 *
 * 시설 종류는 위에 서는 스프라이트가 말해주므로 지면까지 종류별로 나누면
 * 화면이 시끄러워지기만 한다.
 */
export function drawCivicCells(ctx: CanvasRenderingContext2D): void {
  for (let r = 0; r < CIVIC_CELL_COUNT; r++) {
    const hasRoad = r === 1;
    const { ox, oy } = cellOrigin(civicCell(hasRoad));

    ctx.fillStyle = hasRoad ? '#747a78' : '#505657';
    ctx.fillRect(ox, oy, TILE_W, TILE_H);
    ctx.fillStyle = hasRoad ? '#5f6665' : '#414747';
    ctx.fillRect(ox, oy + TILE_HH, TILE_W, TILE_HH);
    drawInsetDiamond(ctx, ox, oy, hasRoad ? '#a8afaa' : '#666d6b');
    ctx.fillStyle = hasRoad ? '#d8dfd5' : '#858c87';
    ctx.fillRect(ox + 29, oy + 14, 7, 4);
    ctx.fillRect(ox + 31, oy + 12, 3, 8);
    clearOutsideDiamond(ctx, ox, oy);
  }
}

/* ---------------------------------------------------------------- *
 * 자리표시용 타일 생성
 * ---------------------------------------------------------------- */

function buildPlaceholderCanvas(): HTMLCanvasElement {
  const columns = ATLAS_COLUMNS;
  const rows = ATLAS_ART_ROWS;
  const canvas = document.createElement('canvas');
  canvas.width = columns * ATLAS_CELL_W;
  canvas.height = rows * ATLAS_CELL_H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = false;

  for (let i = 0; i < TERRAIN_COUNT; i++) {
    const { ox, oy } = cellOrigin(i);
    drawTile(ctx, ox, oy, TERRAIN_COLORS[i] ?? '#ff00ff', i);
  }

  const walls: Array<[number, string, 'left' | 'right']> = [
    [WallCell.SoilLeft, '#6b4f35', 'left'],
    [WallCell.SoilRight, '#8a6844', 'right'],
    [WallCell.RockLeft, '#5e6066', 'left'],
    [WallCell.RockRight, '#7b7e85', 'right'],
  ];
  for (const [index, color, side] of walls) {
    const { ox, oy } = cellOrigin(index);
    drawWall(ctx, ox, oy, color, side);
  }

  return canvas;
}

/**
 * 절벽 한 칸. 평행사변형이 셀 안쪽 32x32 를 꽉 채운다.
 * left  : 윗변 (0,0)->(32,16)
 * right : 윗변 (0,16)->(32,0)
 */
function drawWall(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  color: string,
  side: 'left' | 'right',
): void {
  const w = WALL_ART;
  const h = WALL_ART / 2;
  const topLeftY = side === 'left' ? 0 : h;
  const topRightY = side === 'left' ? h : 0;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ox, oy + topLeftY);
  ctx.lineTo(ox + w, oy + topRightY);
  ctx.lineTo(ox + w, oy + topRightY + h);
  ctx.lineTo(ox, oy + topLeftY + h);
  ctx.closePath();
  ctx.clip();

  ctx.fillStyle = color;
  ctx.fillRect(ox, oy, w, WALL_ART);

  // 지층 결. 옆면이 단색이면 절벽이 종이처럼 보인다.
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  for (let i = 0; i < w; i += 2) {
    const y = side === 'left' ? i / 2 : h - i / 2;
    ctx.fillRect(ox + i, oy + y + 10, 2, 2);
  }
  const shade = ctx.createLinearGradient(ox, oy, ox, oy + WALL_ART);
  shade.addColorStop(0, 'rgba(255,255,255,0.08)');
  shade.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = shade;
  ctx.fillRect(ox, oy, w, WALL_ART);
  ctx.restore();
}

/**
 * 다리 옆면. 위쪽은 콘크리트 상판 테두리와 난간, 아래는 일정한 간격의 교각이다.
 * 교각 사이는 다리 그늘이 진 물 색으로 칠해 다리 밑이 비어 보이게 한다.
 */
function drawBridgeWallCells(ctx: CanvasRenderingContext2D): void {
  const w = WALL_ART;
  const h = WALL_ART / 2;
  for (const [index, side] of [
    [WallCell.BridgeLeft, 'left'],
    [WallCell.BridgeRight, 'right'],
  ] as const) {
    const { ox, oy } = cellOrigin(index);
    ctx.save();
    ctx.clearRect(ox, oy, w, WALL_ART);
    const topAt = (x: number) => (side === 'left' ? x / 2 : h - x / 2);
    ctx.beginPath();
    ctx.moveTo(ox, oy + topAt(0));
    ctx.lineTo(ox + w, oy + topAt(w));
    ctx.lineTo(ox + w, oy + topAt(w) + h);
    ctx.lineTo(ox, oy + topAt(0) + h);
    ctx.closePath();
    ctx.clip();
    const dark = side === 'left';
    // 다리 밑 그늘(물)
    ctx.fillStyle = dark ? '#16384a' : '#1d4a60';
    ctx.fillRect(ox, oy, w, WALL_ART);
    // 교각: 8px 간격, 3px 폭, 위에서 아래까지
    ctx.fillStyle = dark ? '#77756f' : '#9a978f';
    for (let x = 2; x < w; x += 10) ctx.fillRect(ox + x, oy, 3, WALL_ART);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    for (let x = 2; x < w; x += 10) ctx.fillRect(ox + x + 2, oy, 1, WALL_ART);
    // 상판 테두리(두께 5px)와 위쪽 밝은 선(난간)
    for (let x = 0; x < w; x++) {
      const y = oy + topAt(x);
      ctx.fillStyle = dark ? '#8f8c85' : '#b7b4ac';
      ctx.fillRect(ox + x, y, 1, 5);
      ctx.fillStyle = dark ? '#c9c6be' : '#e2dfd7';
      ctx.fillRect(ox + x, y, 1, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(ox + x, y + 5, 1, 1);
    }
    ctx.restore();
  }
}

function diamondPath(ctx: CanvasRenderingContext2D, ox: number, oy: number): void {
  ctx.beginPath();
  ctx.moveTo(ox + TILE_HW, oy);
  ctx.lineTo(ox + TILE_W, oy + TILE_HH);
  ctx.lineTo(ox + TILE_HW, oy + TILE_H);
  ctx.lineTo(ox, oy + TILE_HH);
  ctx.closePath();
}

function drawTile(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  color: string,
  seed: number,
): void {
  ctx.save();
  diamondPath(ctx, ox, oy);
  ctx.clip();

  ctx.fillStyle = color;
  ctx.fillRect(ox, oy, TILE_W, TILE_H);

  // 아래쪽을 살짝 어둡게 해서 평면이 아니라 바닥처럼 보이게 한다.
  const shade = ctx.createLinearGradient(ox, oy, ox, oy + TILE_H);
  shade.addColorStop(0, 'rgba(255,255,255,0.07)');
  shade.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = shade;
  ctx.fillRect(ox, oy, TILE_W, TILE_H);

  // 결정론적인 점무늬. 매번 같은 모양이 나와야 프레임마다 흔들리지 않는다.
  let state = (seed + 1) * 2654435761;
  const rand = (): number => {
    state = (state ^ (state << 13)) >>> 0;
    state = (state ^ (state >>> 17)) >>> 0;
    state = (state ^ (state << 5)) >>> 0;
    return state / 4294967296;
  };

  const speckles = seed === 0 || seed === 1 ? 4 : 14;
  for (let i = 0; i < speckles; i++) {
    const px = ox + Math.floor(rand() * TILE_W);
    const py = oy + Math.floor(rand() * TILE_H);
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.12)';
    ctx.fillRect(px, py, 2, 1);
  }

  ctx.restore();

  // 가장자리 한 줄 — 타일 경계가 보여야 격자 감각이 생긴다.
  ctx.save();
  diamondPath(ctx, ox + 0.5, oy + 0.5);
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}
