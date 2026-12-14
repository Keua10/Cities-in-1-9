/**
 * 튜토리얼 스포트라이트.
 *
 * 화면 전체를 어둡게 덮고, 지금 눌러야 할 곳(버튼 또는 지도 위 칸)만 밝게 뚫는다.
 * - 버튼 구멍: 덮개(blocker)에 clip-path 로 구멍을 내서 그 버튼만 실제로 눌린다.
 * - 칸 구멍: 지도는 덮개가 계속 막고, 밝게 뚫린 칸을 누르면 그 칸을 대신 찍어 준다
 *   (지도가 밀리거나 엉뚱한 칸이 찍히는 일이 없다).
 * 나머지는 눌리지 않는다. 대화창(#guide)은 덮개보다 위라서 "건너뛰기"는 언제나 된다.
 * 카메라가 움직여도 따라가도록 매 프레임 다시 그린다.
 */

export interface ScreenPoly {
  pts: Array<[number, number]>;
}

export type SpotTarget =
  | { kind: 'none' }
  | { kind: 'dim' }
  | { kind: 'element'; el: () => Element | null }
  | {
      kind: 'tiles';
      /** 밝게 보여 줄 칸들(화면 좌표 다각형). 매 프레임 부른다. */
      polys: () => ScreenPoly[];
      /** 눌러야 할 칸(강조 테두리 + 손가락). */
      focus: () => ScreenPoly | null;
      onTap: () => void;
    };

const PAD = 6;

export class Spotlight {
  private svg: SVGSVGElement;
  private blocker: HTMLDivElement;
  private finger: HTMLDivElement;
  private target: SpotTarget = { kind: 'none' };
  private raf = 0;
  /** 구멍의 화면 중심 y(대화창 위치를 고르는 데 쓴다). */
  holeY: number | null = null;

  constructor() {
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.id = 'spot-dim';
    this.svg.setAttribute('aria-hidden', 'true');
    this.blocker = document.createElement('div');
    this.blocker.id = 'spot-block';
    this.finger = document.createElement('div');
    this.finger.id = 'spot-finger';
    this.finger.textContent = '👆';
    this.hide();
    document.body.append(this.svg, this.blocker, this.finger);
    this.blocker.addEventListener('pointerdown', (e) => this.blockerDown(e));
    for (const type of ['wheel', 'contextmenu', 'dblclick'])
      this.blocker.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }

  set(target: SpotTarget): void {
    this.target = target;
    const on = target.kind !== 'none';
    this.svg.style.display = on ? '' : 'none';
    this.blocker.style.display = on ? '' : 'none';
    if (on && !this.raf) this.raf = requestAnimationFrame(this.frame);
    if (!on) this.hide();
  }

  private hide(): void {
    this.svg.style.display = 'none';
    this.blocker.style.display = 'none';
    this.finger.style.display = 'none';
    this.holeY = null;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private frame = (): void => {
    this.raf = 0;
    if (this.target.kind === 'none') return;
    this.draw();
    this.raf = requestAnimationFrame(this.frame);
  };

  private draw(): void {
    const W = innerWidth;
    const H = innerHeight;
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    let holes: string[] = [];
    let outline = '';
    let clip = '';
    let finger: [number, number] | null = null;
    this.holeY = null;
    const t = this.target;
    if (t.kind === 'element') {
      const el = t.el();
      const r = el?.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        const x = r.left - PAD;
        const y = r.top - PAD;
        const w = r.width + PAD * 2;
        const h = r.height + PAD * 2;
        holes = [`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>`];
        outline = `<rect class="spot-ring" x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>`;
        clip = `M${x} ${y}h${w}v${h}h${-w}Z`;
        finger = [r.left + r.width / 2, r.bottom];
        this.holeY = r.top + r.height / 2;
      }
    } else if (t.kind === 'tiles') {
      const polys = t.polys();
      const pts = (p: ScreenPoly) =>
        p.pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
      holes = polys.map((p) => `<polygon points="${pts(p)}"/>`);
      outline = polys.map((p) => `<polygon class="spot-area" points="${pts(p)}"/>`).join('');
      const f = t.focus();
      if (f) {
        outline += `<polygon class="spot-ring" points="${pts(f)}"/>`;
        const cx = f.pts.reduce((s, p) => s + p[0], 0) / f.pts.length;
        const cy = f.pts.reduce((s, p) => s + p[1], 0) / f.pts.length;
        finger = [cx, cy + 6];
        this.holeY = cy;
      }
    }
    this.svg.innerHTML = `
      <defs><mask id="spot-mask"><rect width="${W}" height="${H}" fill="#fff"/><g fill="#000">${holes.join('')}</g></mask></defs>
      <rect class="spot-shade" width="${W}" height="${H}" mask="url(#spot-mask)"/>
      ${outline}`;
    // 버튼 구멍만 실제로 뚫는다(칸 구멍은 덮개가 받아서 대신 찍는다).
    this.blocker.style.clipPath = clip ? `path(evenodd, "M0 0H${W}V${H}H0Z ${clip}")` : 'none';
    if (finger) {
      this.finger.style.display = '';
      this.finger.style.left = `${finger[0]}px`;
      this.finger.style.top = `${finger[1]}px`;
    } else this.finger.style.display = 'none';
  }

  private blockerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    const t = this.target;
    if (t.kind !== 'tiles') return;
    const hit = t.polys().some((p) => inside(p, e.clientX, e.clientY));
    const f = t.focus();
    const near =
      f &&
      Math.hypot(
        e.clientX - f.pts.reduce((s, p) => s + p[0], 0) / f.pts.length,
        e.clientY - f.pts.reduce((s, p) => s + p[1], 0) / f.pts.length,
      ) < 40;
    if (hit || near) t.onTap();
  }
}

function inside(p: ScreenPoly, x: number, y: number): boolean {
  let c = false;
  const v = p.pts;
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    const [xi, yi] = v[i];
    const [xj, yj] = v[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
