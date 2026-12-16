import type { NatureSystem } from '../sim/nature';
import { signOut } from '../net/auth';
import type { AnySaveManager } from '../net/saveManager';
import type { WorldRenderer } from '../render/worldRenderer';
import { bindAdminPanel, type CityResetMode } from './adminPanel';

interface ToolbarDeps {
  nature: NatureSystem;
  mapCenter: () => { tx: number; ty: number };
  centerCamera: () => void;
  renderer: WorldRenderer;
  saver: AnySaveManager;
  loggedIn: boolean;
  /** 관리자 구글 계정인가. */
  isAdmin: boolean;
  getMoney: () => number;
  /** 지금 도시의 하루 세입(지원금 포함)·지출. 경제 밸런스 칸에 보여 준다. */
  getFinance: () => { income: number; upkeep: number; grant?: number };
  setMoney: (amount: number) => Promise<void>;
  /**
   * 도시를 통째로 지우고 다시 시작한다. 되돌릴 수 없다.
   *   'metropolis' — 다 자란 대도시를 심는다.
   *   'empty'      — 빈 땅 + 시작 자금. 학생이 실제로 시작하는 상태다.
   */
  resetCity: (mode: CityResetMode) => Promise<void>;
}

export function bindToolbar(deps: ToolbarDeps): void {
  const { renderer } = deps;
  const gridBtn = document.getElementById('btn-grid');
  const centerBtn = document.getElementById('btn-center');
  const saveBtn = document.getElementById('btn-save');
  const logoutBtn = document.getElementById('btn-logout');

  gridBtn?.setAttribute('aria-pressed', String(renderer.showGrid));

  gridBtn?.addEventListener('click', () => {
    renderer.showGrid = !renderer.showGrid;
    gridBtn.setAttribute('aria-pressed', String(renderer.showGrid));
    renderer.forceRedraw();
  });
  centerBtn?.addEventListener('click', deps.centerCamera);
  const cleanBtn = document.getElementById('btn-clean-view');
  const cityBtn = document.getElementById('btn-city-info');
  cleanBtn?.addEventListener('click', () => {
    const clean = document.body.classList.toggle('clean-view');
    document.dispatchEvent(new Event('close-game-panels'));
    document.body.classList.remove('city-info-open');
    cityBtn?.setAttribute('aria-expanded', 'false');
    cleanBtn.setAttribute('aria-pressed', String(clean));
    cleanBtn.textContent = clean ? '정보 다시 보기' : '화면 정리';
  });

  saveBtn?.addEventListener('click', () => {
    void deps.saver.saveNow();
  });

  bindAdminPanel(deps);

  if (!deps.loggedIn) {
    logoutBtn?.setAttribute('hidden', '');
    saveBtn?.setAttribute('hidden', '');
  }
  logoutBtn?.addEventListener('click', () => {
    void (async () => {
      await deps.saver.saveNow();
      await signOut();
      location.reload();
    })();
  });
}
