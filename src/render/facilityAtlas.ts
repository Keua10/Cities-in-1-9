import { Texture } from 'pixi.js';
import { TILE_W } from '../core/constants';
import { FACILITY_COUNT } from '../sim/buildings';
import { FACILITY_SPECS } from '../sim/facilities';
import { facilityArt } from './facilityArt';

/** 띠 순서. 4칸(2단계 시설)은 PNG 시트 좌표가 바뀌지 않게 맨 아래에 붙인다. */
export const FACILITY_SPANS = [1, 2, 3, 5, 7, 4] as const;
export function facilityCellSize(span: number): number {
  return span * TILE_W;
}
export function facilityBandY(span: number): number {
  let y = 0;
  for (const s of FACILITY_SPANS) {
    if (s === span) break;
    y += facilityCellSize(s);
  }
  return y;
}
/** Retain existing atlas coordinates/IDs for all 26 facilities. */
export const FACILITY_ATLAS_COLUMN: readonly number[] = [
  0, 1, 0, 1, 0, 2, 2, 3, 4, 5, 3, 6, 4, 5, 6, 7, 7, 1, 8, 9, 10, 11, 0, 0, 1, 1, 2,
  // 식량 시설 27~35: 기존 칸 오른쪽의 빈 열에 코드로 그린다(PNG 시트는 그대로).
  2, 12, 13, 3, 14, 15, 8, 9, 16,
  // 자원 시설 36~47: 1단계 광산(3칸) 17~19, 2단계(5칸) 4~6, 3단계(7칸) 2~4,
  // 제철소·정유소·석탄 화력(5칸) 7~9. 아틀라스 너비 4,096px 안에 들어가게 둔다.
  17, 18, 19, 4, 5, 6, 2, 3, 4, 7, 8, 9,
  // 군사 48~50: 병영(5칸) 10, 참호·벙커(1칸) 3, 점령타워(2칸) 10.
  10, 3, 10,
  // 군사 51~58: 군수(3칸) 20, 전차(5칸) 11, 레이더(2칸) 11, 공항·해군·공항2·미사일 기지(7칸) 5~8,
  // 미사일 방어(2칸) 12. 너비 4,096px 안.
  20, 11, 11, 5, 6, 7, 8, 12,
  // 피드백 1차: 정찰타워(1칸) 4, 벌목장·탄약 공장(3칸) 21·22
  4, 21, 22,
  // 피드백 2차: 2단계(대형) 시설 13종, 모두 4칸 0~12
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
  // 75 정화조(2칸) 13
  13,
];
/** facilities-v2.png 에 들어 있는 시설(0~25). 그 뒤는 코드로 그린다. */
export const FACILITY_SHEET_KINDS = 26;
const SHEET_KINDS = FACILITY_SHEET_KINDS;
/** PNG 시트 크기. 시트에 없는 시설이 늘어도 시트 규격은 바뀌지 않는다. */
export const FACILITY_SHEET_W = Math.max(
  ...FACILITY_SPECS.filter((s) => s.kind < SHEET_KINDS).map(
    (s) => (FACILITY_ATLAS_COLUMN[s.kind] + 1) * facilityCellSize(s.span),
  ),
);
/** 코드로 그리는 시설: 지하철역(26)과 식량 시설(27~). */
export function isCodePaintedFacility(kind: number): boolean {
  return kind >= SHEET_KINDS;
}
export const FACILITY_ATLAS_W = Math.max(
  ...FACILITY_SPECS.map((s) => (FACILITY_ATLAS_COLUMN[s.kind] + 1) * facilityCellSize(s.span)),
);
export const FACILITY_ATLAS_H = FACILITY_SPANS.reduce(
  (sum, span) => sum + facilityCellSize(span),
  0,
);
/** PNG 시트 높이: 4칸 띠(2단계 시설, 코드로 그림)가 붙기 전의 띠들만. */
export const FACILITY_SHEET_H = FACILITY_SPANS.filter((s) => s !== 4).reduce(
  (sum, span) => sum + facilityCellSize(span),
  0,
);
export interface FacilityAtlas {
  texture: Texture;
  placeholder: boolean;
  uv(kind: number): [number, number, number, number];
}
function drawRange(ctx: CanvasRenderingContext2D, start: number, end: number): void {
  for (let kind = start; kind < end; kind++) {
    const span = FACILITY_SPECS[kind].span;
    facilityArt(kind).paint(
      ctx,
      FACILITY_ATLAS_COLUMN[kind] * facilityCellSize(span),
      facilityBandY(span),
    );
  }
}
export function drawFacilityAtlas(ctx: CanvasRenderingContext2D): void {
  drawRange(ctx, 0, FACILITY_COUNT);
}
// Compatibility entry points used by atlas tooling.
export function drawWaterFacilities(ctx: CanvasRenderingContext2D): void {
  drawRange(ctx, 7, 11);
}
export function drawPowerFacilities(ctx: CanvasRenderingContext2D): void {
  drawRange(ctx, 11, 14);
}
export function drawSanitationFacilities(ctx: CanvasRenderingContext2D): void {
  drawRange(ctx, 14, 17);
}
export function drawSpecialFacilities(ctx: CanvasRenderingContext2D): void {
  drawRange(ctx, 17, FACILITY_COUNT);
}
export const FACILITY_SPRITE_SOURCE = '/sprites/facilities-v2.png?v=1';
const sheetCache = new Map<string, Promise<HTMLImageElement>>();
export function loadFacilitySpriteSheet(
  source = FACILITY_SPRITE_SOURCE,
): Promise<HTMLImageElement> {
  let pending = sheetCache.get(source);
  if (!pending) {
    pending = (async () => {
      const image = new Image();
      image.src = source;
      await image.decode();
      if (image.naturalWidth !== FACILITY_SHEET_W || image.naturalHeight !== FACILITY_SHEET_H)
        throw new Error(`시설 아틀라스 규격 오류: ${image.naturalWidth}x${image.naturalHeight}`);
      return image;
    })();
    sheetCache.set(source, pending);
    void pending.catch(() => sheetCache.delete(source));
  }
  return pending;
}

/** Catalog and live city consume the same native sprite cells. */
export async function paintFacilityThumbnail(
  ctx: CanvasRenderingContext2D,
  kind: number,
): Promise<void> {
  const size = facilityCellSize(FACILITY_SPECS[kind].span);
  if (isCodePaintedFacility(kind)) {
    facilityArt(kind).paint(ctx);
    return;
  }
  try {
    const image = await loadFacilitySpriteSheet();
    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      image,
      FACILITY_ATLAS_COLUMN[kind] * size,
      facilityBandY(FACILITY_SPECS[kind].span),
      size,
      size,
      0,
      0,
      size,
      size,
    );
  } catch {
    facilityArt(kind).paint(ctx);
  }
}

export async function loadFacilityAtlas(source = FACILITY_SPRITE_SOURCE): Promise<FacilityAtlas> {
  const canvas = document.createElement('canvas');
  canvas.width = FACILITY_ATLAS_W;
  canvas.height = FACILITY_ATLAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D 캔버스를 만들 수 없습니다');
  ctx.imageSmoothingEnabled = false;
  let placeholder = false;
  try {
    ctx.drawImage(await loadFacilitySpriteSheet(source), 0, 0);
  } catch (error) {
    placeholder = true;
    console.warn('시설 아틀라스를 읽지 못해 기존 코드 그림으로 대체합니다.', error);
    drawFacilityAtlas(ctx);
  }
  for (let kind = SHEET_KINDS; kind < FACILITY_COUNT; kind++) {
    const span = FACILITY_SPECS[kind].span;
    facilityArt(kind).paint(
      ctx,
      FACILITY_ATLAS_COLUMN[kind] * facilityCellSize(span),
      facilityBandY(span),
    );
  }
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  texture.source.autoGenerateMipmaps = false;
  return {
    texture,
    placeholder,
    uv(kind) {
      const size = facilityCellSize(FACILITY_SPECS[kind].span),
        x = FACILITY_ATLAS_COLUMN[kind] * size,
        y = facilityBandY(FACILITY_SPECS[kind].span);
      return [
        x / canvas.width,
        y / canvas.height,
        (x + size) / canvas.width,
        (y + size) / canvas.height,
      ];
    },
  };
}
