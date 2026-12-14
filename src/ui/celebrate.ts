import { audio } from '../audio/audio';
import { reducedMotion } from '../core/motion';
import { GUIDE_NAME } from './guide/portrait';

/**
 * 중요한 이벤트 연출.
 *
 * - big: 화면 가운데 크게. 게임은 멈추지 않고 화면만 살짝 어둡게. 3초 뒤 저절로 닫히고,
 *   아무 데나 누르면 바로 닫힌다. 확인 버튼은 없다("한 번 쉬어 가는" 장면 전환).
 * - small: 위쪽 띠로 3초.
 * 여러 개가 겹치면 하나씩 차례로 보여 준다. 손가락·마우스를 누르고 있는 동안(드래그로
 * 짓는 중)에는 시작하지 않고 뗄 때까지 미룬다.
 */
export interface BigEvent {
  kind: 'big';
  ribbon: string;
  /** 문장 안 숫자. from 이 있으면 from → to 로 넘어간다. */
  from?: number;
  to: number | string;
  title: string;
  chips?: string[];
  say?: string;
  sound?: boolean;
}
export interface SmallEvent {
  kind: 'small';
  icon: string;
  text: string;
}
export type CelebrationEvent = BigEvent | SmallEvent;

const HOLD_MS = 3000;
const SMALL_MS = 3000;

export class Celebrations {
  private queue: CelebrationEvent[] = [];
  private busy = false;
  private pointerDown = false;
  private root: HTMLElement;
  private strip: HTMLElement;
  private closeTimer = 0;
  /** 큰 연출이 하나 끝날 때마다 부른다(해금 안내를 그 뒤에 잇기 위해). */
  onIdle?: () => void;
  /** 숫자가 바뀌는 순간 HUD 를 갱신하고 싶을 때. */
  onFlip?: (ev: BigEvent) => void;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'celebrate';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-live', 'polite');
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="cel-box">
        <div class="cel-rays"></div>
        <div class="cel-crest">
          <svg viewBox="0 0 132 146" aria-hidden="true">
            <path d="M66 6 122 24v46c0 36-24 60-56 72C34 130 10 106 10 70V24Z" fill="#e8a53a" stroke="#7a3a10" stroke-width="5"/>
            <path d="M66 18 110 32v38c0 29-19 49-44 59C41 119 22 99 22 70V32Z" fill="#f2cf7a"/>
            <path d="M44 22l8-14 14 10 14-10 8 14" fill="#e8a53a" stroke="#7a3a10" stroke-width="4" stroke-linejoin="round"/>
          </svg>
          <div class="cel-flash"></div>
          <div class="cel-num"><span class="cel-old"></span><span class="cel-new"></span></div>
        </div>
        <div class="cel-ribbon"></div>
        <div class="cel-title"></div>
        <div class="cel-chips"></div>
        <div class="cel-say"></div>
        <div class="cel-bar"><b></b></div>
      </div>`;
    this.strip = document.createElement('div');
    this.strip.id = 'celebrate-strip';
    this.strip.hidden = true;
    document.body.append(this.root, this.strip);
    this.root.addEventListener('click', () => this.closeBig());
    addEventListener('pointerdown', () => (this.pointerDown = true), true);
    const up = () => {
      this.pointerDown = false;
      this.pump();
    };
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
  }

  get active(): boolean {
    return this.busy || this.queue.length > 0;
  }

  push(ev: CelebrationEvent): void {
    this.queue.push(ev);
    this.pump();
  }

  private pump(): void {
    if (this.busy || this.pointerDown || !this.queue.length) return;
    const ev = this.queue.shift()!;
    this.busy = true;
    if (ev.kind === 'big') this.showBig(ev);
    else this.showSmall(ev);
  }

  private done(): void {
    this.busy = false;
    if (this.queue.length) this.pump();
    else this.onIdle?.();
  }

  private showSmall(ev: SmallEvent): void {
    this.strip.innerHTML = '<span class="cel-ic"></span><span class="cel-tx"></span>';
    this.strip.querySelector('.cel-ic')!.textContent = ev.icon;
    this.strip.querySelector('.cel-tx')!.textContent = ev.text;
    this.strip.hidden = false;
    this.strip.classList.remove('out');
    void this.strip.offsetWidth;
    this.strip.classList.add('in');
    window.setTimeout(() => {
      this.strip.classList.add('out');
      window.setTimeout(() => {
        this.strip.hidden = true;
        this.strip.classList.remove('in', 'out');
        this.done();
      }, 300);
    }, SMALL_MS);
  }

  private showBig(ev: BigEvent): void {
    const q = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    const crest = q('.cel-crest');
    crest.classList.remove('flip');
    q('.cel-old').textContent = ev.from !== undefined ? String(ev.from) : String(ev.to);
    q('.cel-new').textContent = String(ev.to);
    q('.cel-ribbon').textContent = ev.ribbon;
    q('.cel-title').textContent = ev.title;
    q('.cel-say').textContent = ev.say ? `${GUIDE_NAME} · "${ev.say}"` : '';
    const chips = q('.cel-chips');
    chips.innerHTML = '';
    (ev.chips ?? []).slice(0, 8).forEach((t, i) => {
      const c = document.createElement('i');
      c.textContent = t;
      c.style.transitionDelay = `${0.75 + i * 0.08}s`;
      chips.append(c);
    });
    this.root.hidden = false;
    document.body.classList.remove('cel-out');
    void this.root.offsetWidth;
    document.body.classList.add('cel-on');
    const flip = () => {
      crest.classList.add('flip');
      this.onFlip?.(ev);
      if (ev.sound !== false) audio.play('levelUp');
      if (!reducedMotion()) this.burst();
    };
    if (ev.from === undefined) crest.classList.add('flip', 'same');
    window.setTimeout(() => {
      if (ev.from !== undefined) flip();
      else {
        this.onFlip?.(ev);
        if (ev.sound !== false) audio.play('levelUp');
        if (!reducedMotion()) this.burst();
      }
    }, 600);
    this.closeTimer = window.setTimeout(() => this.closeBig(), HOLD_MS + 300);
  }

  private closeBig(): void {
    if (!document.body.classList.contains('cel-on')) return;
    window.clearTimeout(this.closeTimer);
    document.body.classList.add('cel-out');
    window.setTimeout(() => {
      document.body.classList.remove('cel-on', 'cel-out');
      this.root.hidden = true;
      this.root.querySelector('.cel-crest')!.classList.remove('flip', 'same');
      this.done();
    }, 350);
  }

  private burst(): void {
    const box = this.root.querySelector('.cel-box')!;
    const cols = ['#f2cf7a', '#6fd3b8', '#e2574c', '#ffffff'];
    for (let i = 0; i < 26; i++) {
      const e = document.createElement('div');
      e.className = 'cel-conf';
      e.style.background = cols[i % 4];
      const a = Math.random() * Math.PI * 2;
      const r = 90 + Math.random() * 120;
      e.style.setProperty('--x', `${Math.cos(a) * r}px`);
      e.style.setProperty('--y', `${Math.sin(a) * r + 60}px`);
      e.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
      box.append(e);
      window.setTimeout(() => e.remove(), 1300);
    }
  }
}
