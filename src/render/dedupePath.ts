/**
 * 연달아 같은 점을 뺀다(닫힌 선이면 끝점이 첫 점과 같을 때도 뺀다).
 * PixiJS 선(stroke)은 길이 0 인 마디에서 방향을 0 으로 나눠 NaN 꼭짓점을 만든다.
 * PC GPU 는 NaN 삼각형을 버리지만 안드로이드 태블릿·크롬북(Mali·Adreno)은 화면 한가운데로
 * 보내서, 테두리마다 화면 중앙으로 뻗는 부채꼴 선이 생긴다(2026-12-15 서버 오픈 때 발견).
 */
export function dedupePath(pts: number[], closed: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i];
    const y = pts[i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const n = out.length;
    if (n && Math.abs(out[n - 2] - x) < 1e-6 && Math.abs(out[n - 1] - y) < 1e-6) continue;
    out.push(x, y);
  }
  while (
    closed &&
    out.length >= 4 &&
    Math.abs(out[0] - out[out.length - 2]) < 1e-6 &&
    Math.abs(out[1] - out[out.length - 1]) < 1e-6
  )
    out.length -= 2;
  return out;
}
