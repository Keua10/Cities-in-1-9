/**
 * 안내 인물 "구 영감"의 초상. 그림 파일 없이 SVG 로 그린다(64×64 기준).
 * 표정은 눈썹·눈·입만 바꾼다.
 */
export type Mood = 'base' | 'smile' | 'worry' | 'wow';

const FACE: Record<Mood, { brow: string; eyes: string; mouth: string }> = {
  base: {
    brow: 'M20 25 l8 -1 M36 24 l8 1',
    eyes: '<circle cx="25" cy="30" r="2"/><circle cx="39" cy="30" r="2"/>',
    mouth: 'M28 45 q4 2 8 0',
  },
  smile: {
    brow: 'M20 24 l8 -2 M36 22 l8 2',
    eyes: '<path d="M22 31 q3 -3 6 0 M36 31 q3 -3 6 0" fill="none" stroke="#3a2614" stroke-width="2" stroke-linecap="round"/>',
    mouth: 'M27 44 q5 5 10 0',
  },
  worry: {
    brow: 'M20 24 l8 2 M36 26 l8 -2',
    eyes: '<circle cx="25" cy="31" r="2"/><circle cx="39" cy="31" r="2"/>',
    mouth: 'M28 47 q4 -3 8 0',
  },
  wow: {
    brow: 'M20 22 l8 -2 M36 20 l8 2',
    eyes: '<circle cx="25" cy="30" r="2.6"/><circle cx="39" cy="30" r="2.6"/>',
    mouth: 'M30 44 a2.5 3 0 1 0 5 0 a2.5 3 0 1 0 -5 0',
  },
};

export function portraitSvg(mood: Mood): string {
  const f = FACE[mood];
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
  <rect width="64" height="64" rx="12" fill="#2f4a3c"/>
  <path d="M6 64 q2 -14 26 -16 q24 2 26 16z" fill="#6a4a8c"/>
  <path d="M26 50 l6 6 l6 -6" fill="#f2cf7a"/>
  <ellipse cx="32" cy="32" rx="16" ry="18" fill="#f1c9a0"/>
  <path d="M16 30 q0 -16 16 -17 q16 1 16 17 q-3 -9 -16 -10 q-13 1 -16 10z" fill="#e9e4da"/>
  <path d="M18 40 q14 18 28 0 q-2 10 -14 14 q-12 -4 -14 -14z" fill="#f4f1ea"/>
  <path d="${f.brow}" stroke="#d8d3c8" stroke-width="3" stroke-linecap="round"/>
  <g fill="#3a2614">${f.eyes}</g>
  <path d="${f.mouth}" fill="${mood === 'wow' ? '#7a3a2a' : 'none'}" stroke="#7a3a2a" stroke-width="2" stroke-linecap="round"/>
  <ellipse cx="22" cy="37" rx="3" ry="1.6" fill="#e9a08a" opacity=".6"/>
  <ellipse cx="42" cy="37" rx="3" ry="1.6" fill="#e9a08a" opacity=".6"/>
  <path d="M10 18 q22 -16 44 0 l-3 3 q-19 -10 -38 0z" fill="#3a2a1e"/>
</svg>`;
}

export const GUIDE_NAME = '구 영감';
