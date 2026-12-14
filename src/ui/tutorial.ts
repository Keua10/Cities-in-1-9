import type { TutorialState } from '../net/types';
import type { MacroSim } from '../sim/macro';
import { FACILITY_SPECS } from '../sim/facilities';
import { CITY_LEVELS, FACILITY_UNLOCK_LEVEL } from '../sim/progression';
import { POWER_SPECS, WIRE_COST } from '../sim/config/power';
import { PIPE_COST, WATER_SPECS } from '../sim/config/water';
import { COST_ROAD, COST_ZONE } from '../sim/config/macro';
import { Celebrations } from './celebrate';
import { GUIDE_NAME, portraitSvg, type Mood } from './guide/portrait';
import { formatMoney } from './money';
import type { ToolId, Tools } from './tools';

/**
 * 튜토리얼 (설계안: 프로젝트 문서 claude/튜토리얼-설계안.md).
 *
 * 안내 인물 "구 영감"이 화면 아래 대화창에서 말한다.
 *  1) 첫 튜토리얼: 레벨 1 에서 쓸 수 있는 것만. 계산식 대신 인과관계 한 줄씩.
 *     지어 보는 단계는 영감이 돈을 대 준다(단계마다 한 번). 건너뛰면 남은 지원금을 한 번에 준다.
 *  2) 레벨업 연출: 화면 가운데 크게, 3초 뒤 저절로 닫힘(celebrate.ts).
 *  3) 해금 안내: 레벨업 연출이 끝난 뒤, 또는 새 종류 건물이 열릴 때. 군사는 여러 장.
 *  4) 문제 상황 안내: 처음 생겼을 때 한 번(걱정 표정).
 *  5) 작은 연출: 첫 입주, 인구 100/1,000/10,000.
 * 상태는 macro.tutorial 에 저장돼 새로고침해도 이어진다.
 */

type Done =
  | { tool: (tool: ToolId, kind: number) => boolean }
  | { click: string }
  | { check: (sim: MacroSim) => boolean };

interface Step {
  title: string;
  /** 영감 대사. 한 줄씩 넘긴다. */
  lines: string[];
  mood?: Mood;
  /** 〔인과〕 마지막 줄 아래 작게 보여 준다. */
  why?: string;
  pay?: number;
  task?: string;
  done?: Done;
  /** 빛나게 할 버튼(CSS 선택자). */
  glow?: string;
}

const ROAD_PAY = COST_ROAD * 60;
const ZONE_PAY = COST_ZONE * 120;
const WIND_KIND = 11;
const FIRE_KIND = 0;
const POWER_PAY = FACILITY_SPECS[WIND_KIND].cost + WIRE_COST * 30;
const WATER_PAY = FACILITY_SPECS[7].cost + FACILITY_SPECS[9].cost + PIPE_COST * 60;
const FIRE_PAY = FACILITY_SPECS[FIRE_KIND].cost;

const cat = (id: string) => `[data-category="${id}"]`;

const STEPS: readonly Step[] = [
  {
    title: '어서 오게나',
    mood: 'smile',
    lines: [
      '좋네, 그럼 시작해 보세!',
      '나는 이 땅에 처음 길을 낸 사람일세. 이제 이 도시를 자네에게 맡기려 하네.',
      '처음 몇 가지만 같이 해 보세나.',
    ],
  },
  {
    title: '둘러보기',
    lines: [
      '지도를 끌면 움직이고, 휠이나 두 손가락으로 당기면 가까이 보인다네.',
      '땅에 진한 테두리가 있는 곳은 높이가 바뀌는 곳이니 눈여겨보게.',
    ],
  },
  {
    title: '도로',
    lines: ['모든 건 길에서 시작하지.', '이번엔 특별히 내가 돈을 낼테니 한 번 지어보게나!'],
    why: '도로에 닿은 땅만 개발된다네. 높이가 한 칸 넘게 차이 나는 곳에는 길을 못 낸다네.',
    pay: ROAD_PAY,
    task: '[교통] → 도로를 한 줄 놓아 보게',
    done: { tool: (t) => t === 'road' },
    glow: cat('transport'),
  },
  {
    title: '구역',
    lines: [
      '길 옆에 사람이 살 곳, 장사할 곳, 일할 곳을 정해 주게.',
      '집은 사람들이 알아서 짓는다네. 이것도 내가 내지!',
    ],
    why: '주거는 사람을, 상업·공업은 일자리를 만든다네. 한쪽만 많으면 빈집이나 빈 가게가 생기지.',
    pay: ZONE_PAY,
    task: '[구역]에서 주거·상업·공업을 칠해 보게',
    done: { tool: (t) => t === 'zoneR' || t === 'zoneC' || t === 'zoneI' },
    glow: cat('zones'),
  },
  {
    title: '전기',
    lines: ['불이 안 들어오는 집엔 아무도 안 산다네.', '바람개비 하나 세우고 전선으로 이어 보세.'],
    why: '전기가 없으면 건물이 어느 정도 이상 크지 못한다네.',
    pay: POWER_PAY,
    task: '[전기]에서 풍력 발전소를 지어 보게',
    done: { tool: (t, k) => t === 'facility' && !!POWER_SPECS[k] },
    glow: cat('power'),
  },
  {
    title: '상수도·하수도',
    lines: [
      '물이 들어오고 나가야 사람이 살지.',
      '펌프로 물을 끌어오고, 방류구로 내보내게. 관은 직접 이은 칸끼리만 이어진다는 걸 잊지 말게.',
    ],
    why: '물이 없어도 크지 못한다네. 상수도와 하수도는 따로 깔아야 하지.',
    pay: WATER_PAY,
    task: '[수도]에서 급수나 하수 시설을 지어 보게',
    done: { tool: (t, k) => t === 'facility' && !!WATER_SPECS[k] },
    glow: cat('water'),
  },
  {
    title: '첫 입주',
    lines: ['자, 이제 기다려 보게.', '처음 한동안은 사람들이 아주 빨리 몰려든다네.'],
    why: '처음 40분은 빨리 크는 시기일세. 시간은 대륙의 모두가 같이 쓴다네.',
    task: '첫 주민이 들어올 때까지 기다려 보게',
    done: { check: (sim) => sim.stats.population > 0 },
  },
  {
    title: '공공시설',
    lines: [
      '사람이 늘면 불도 나고 아픈 이도 생기지.',
      '소방서 하나 놓아 보게나. 이번에도 내가 내겠네.',
    ],
    why: '소방·경찰·병원·학교는 길로 닿는 곳만 돌본다네. 안 닿으면 주민 만족도가 떨어지고, 시설마다 매일 유지비가 든다네.',
    pay: FIRE_PAY,
    task: '[공공]에서 소방서를 지어 보게',
    done: { tool: (t, k) => t === 'facility' && k === FIRE_KIND },
    glow: cat('service'),
  },
  {
    title: '돈의 흐름',
    lines: [
      '이제부턴 자네 돈일세. 세금이 들어오고 유지비가 나가지.',
      '세금을 너무 올리면 사람들이 떠난다네.',
    ],
    why: '인구·일자리 → 세금 수입. 시설 → 유지비. 세율을 올리면 수입은 늘지만 만족도는 떨어진다네.',
    task: '도시 정보를 열어 보게',
    done: { click: '#btn-city-info' },
    glow: '#btn-city-info',
  },
  {
    title: '살기 좋은 곳',
    mood: 'worry',
    lines: [
      '공장 연기 옆에서 살고 싶은 사람은 없지. 공업은 집에서 떨어뜨려 두게.',
      '건물을 누르면 무엇이 모자란지 보여 준다네. 빨간 칩이 고칠 것일세.',
    ],
    why: '만족도를 올리는 것: 서비스·공원. 내리는 것: 공장 연기·혼잡·높은 세금.',
  },
  {
    title: '도시 레벨',
    lines: [
      '번영도와 땅, 둘 다 채우면 도시가 한 단계 커진다네.',
      '그러면 새 건물을 쓸 수 있지. 새로운 게 열리면 그때 내가 또 오겠네.',
    ],
    why: '번영도는 인구·입주율·흑자로 쌓인다네. 레벨 = 번영도 + 영토(청크 수).',
  },
  {
    title: '영토와 대륙',
    lines: ['땅이 모자라면 넓혀야지.', '저 너머엔 다른 시장들도 있다네. 지구 단추를 눌러 보게.'],
    why: '영토를 넓혀야 레벨이 오른다네. 안 가 본 곳은 흐리게 보이지.',
    task: '대륙 지도를 열어 보게',
    done: { click: '#btn-continent' },
    glow: '#btn-continent',
  },
  {
    title: '이제 자네 차례',
    mood: 'smile',
    lines: [
      '나머지는 해 보면서 익히게나.',
      '첫 목표는 인구 100명, 그리고 도시 레벨 2일세. 행운을 비네!',
    ],
  },
];

/* ---------------- 해금 안내 ---------------- */

interface Topic {
  id: string;
  /** 이 레벨에 오르면 연다. */
  level?: number;
  /** 이 시설 중 하나가 열리면 연다. */
  kinds?: readonly number[];
  title: string;
  pages: string[];
  mood?: Mood;
}

const TOPICS: readonly Topic[] = [
  {
    id: 'lv2',
    level: 2,
    title: '소읍이 되었네',
    pages: [
      '중산층 건물과 공원이 열렸다네.',
      '중산층은 공원 같은 복지를 더 원한다네. 모자라면 좋은 건물이 안 들어서지.',
      '강가에는 하천 취수장을, 들판엔 과수원·목장을 지을 수 있네. 사람은 먹어야 사니까.',
    ],
  },
  {
    id: 'lv3',
    level: 3,
    title: '소도시가 되었네',
    pages: [
      '가스 발전소는 전기를 많이 만들지만 연료비가 든다네.',
      '통신탑은 멀리까지 보게 해 주지. 화장시설·양계장·어업 기지도 열렸네.',
    ],
  },
  {
    id: 'lv4',
    level: 4,
    title: '성장 도시가 되었네',
    pages: [
      '수도를 4×4 로 넓힐 수 있게 되었네. 수도는 작은 전쟁에서 보호받는 땅일세.',
      '하수처리장은 강을 덜 더럽힌다네. 체육시설·교도소·온실 단지도 열렸지.',
    ],
  },
  {
    id: 'lv5',
    level: 5,
    title: '지방 도시가 되었네',
    pages: [
      '공항과 항구가 열렸네. 공항은 활주로와 유도로를 먼저 이어야 비행기가 다닌다네.',
      '태양광 발전, 식품 가공 공장도 쓸 수 있네.',
    ],
  },
  {
    id: 'lv6',
    level: 6,
    title: '대도시가 되었네',
    pages: [
      '고소득 건물이 열렸네.',
      '고소득층은 복지와 서비스를 가장 많이 원한다네. 공원과 학교를 챙기게.',
    ],
  },
  {
    id: 'lv7',
    level: 7,
    title: '광역 도시가 되었네',
    pages: ['수도를 6×6 으로 넓힐 수 있네. 이제 어엿한 큰 나라의 중심일세.'],
  },
  {
    id: 'military',
    kinds: [48, 49],
    title: '군사 시설이 열렸네',
    mood: 'worry',
    pages: [
      '걱정 말게. 기본 땅과 수도는 작은 전쟁에선 빼앗기지 않는다네.',
      '병영을 짓고 병사를 모으게. 부대를 골라 목적지를 누르면 길을 찾아 움직인다네.',
      '높은 곳·산·강·골짜기가 싸움을 바꾼다네. 골짜기 양옆에 숨으면 먼저 칠 수 있지.',
      '전쟁은 양쪽이 다 접속해 있어야 시작되고, 24시간 뒤에 결과가 난다네.',
      '휴전도, 항복도, 배상도 있다네. 싸움만이 답은 아닐세.',
      '동맹을 맺을 수 있지만, 언제든 배신할 수 있다는 것도 기억하게.',
      '남의 영해·영공을 허락 없이 넘으면 공격받을 수 있다네.',
    ],
  },
  {
    id: 'mine',
    kinds: [36, 37, 38],
    title: '광산이 열렸네',
    pages: [
      '철·석탄·석유 매장지가 있는 곳에만 지을 수 있다네. 광산을 고르면 매장지가 보이지.',
      '캔 자원은 다른 시설이 쓰고, 다 캐면 멈춘다네.',
    ],
  },
  {
    id: 'consumer',
    kinds: [45, 46, 47],
    title: '자원을 쓰는 공장이 열렸네',
    pages: ['제철소·정유소·석탄 화력은 광산 자원을 받아 돌아간다네. 원료가 떨어지면 멈추지.'],
  },
  {
    id: 'tower',
    kinds: [50],
    title: '점령타워가 열렸네',
    pages: ['영토를 넓히는 건물일세. 수도와 길로 이어져 있어야 영토가 유지된다네.'],
  },
  {
    id: 'scout',
    kinds: [59],
    title: '정찰타워가 열렸네',
    pages: ['주변 안개를 걷어 다른 도시와 부대의 움직임을 보여 준다네.'],
  },
  {
    id: 'lumber',
    kinds: [60],
    title: '벌목장이 열렸네',
    pages: ['숲 가까이 지으면 나무를 얻는다네. 나무는 탄약 같은 다른 생산에 쓰이지.'],
  },
  {
    id: 'ammo',
    kinds: [61],
    title: '탄약 공장이 열렸네',
    pages: ['자원으로 탄약을 만든다네. 부대가 싸울 때 탄약을 쓰지.'],
  },
  {
    id: 'army2',
    kinds: [51, 52, 53, 54, 55, 56, 57, 58],
    title: '새 군사 기지가 열렸네',
    pages: [
      '군수·전차·레이더·공군·해군·미사일 기지가 차례로 열린다네. 기지마다 만드는 부대가 다르지.',
    ],
  },
  {
    id: 'tier2',
    kinds: [62, 63, 68, 72],
    title: '큰 시설이 열렸네',
    pages: ['기존 시설의 큰 버전이 열렸다네. 더 넓은 곳을 돌보지만 유지비도 크다네.'],
  },
];

function topicLevel(t: Topic): number {
  if (t.level) return t.level;
  return Math.min(...(t.kinds ?? []).map((k) => FACILITY_UNLOCK_LEVEL[k] ?? 99));
}

/* ---------------- 문제 상황 안내 ---------------- */

interface Hint {
  id: string;
  test: (sim: MacroSim) => boolean;
  lines: string[];
}

const HINTS: readonly Hint[] = [
  {
    id: 'stranded',
    test: (s) => s.stats.strandedBuildings > 0,
    lines: [
      '길에 닿지 않은 건물이 있구먼.',
      '도로에 닿아야 사람이 들어온다네. 그 건물 앞까지 길을 이어 주게.',
    ],
  },
  {
    id: 'utility',
    test: (s) => s.stats.utilityStarvedBuildings > 0,
    lines: [
      '전기나 물이 안 닿는 집이 있구먼.',
      '발전량이 모자라거나 전선이 끊겼는지, 관이 정수장에 이어졌는지 보게. 건물을 누르면 이유가 나온다네.',
    ],
  },
  {
    id: 'deficit',
    test: (s) => s.stats.buildings > 10 && s.stats.dailyIncome < s.stats.dailyUpkeep,
    lines: [
      '어허, 나가는 돈이 들어오는 돈보다 많구먼.',
      '유지비 큰 시설이 너무 많지 않은지, 세율이 너무 낮지 않은지 도시 정보에서 보게.',
    ],
  },
  {
    id: 'vacancy',
    test: (s) => s.stats.buildings > 20 && s.stats.occupancy < 0.55,
    lines: [
      '빈집이나 빈 가게가 많구먼.',
      '사는 사람과 일자리가 맞는지 보게. 한쪽만 늘리면 다른 쪽이 빈다네.',
    ],
  },
  {
    id: 'environment',
    test: (s) => s.stats.buildings > 20 && s.stats.environment < 0.35,
    lines: [
      '공기가 탁해졌구먼.',
      '공장이 집과 너무 가까운 것 같네. 공원을 두거나 공업을 떨어뜨려 보게.',
    ],
  },
  {
    id: 'deadFacility',
    test: (s) => s.stats.deadFacilities > 0,
    lines: ['길에 닿지 않은 시설이 있구먼.', '시설도 도로로 이어져야 일을 한다네.'],
  },
  {
    id: 'amenity',
    test: (s) => s.cityLevel >= 2 && s.stats.buildings > 30 && s.stats.amenityFulfilled < 0.5,
    lines: [
      '좋은 집이 잘 안 들어서는구먼.',
      '형편이 나은 사람일수록 공원 같은 복지를 더 원한다네. 사는 곳 근처에 공원을 두게.',
    ],
  },
];

const MILESTONES = [100, 1_000, 10_000, 100_000];

/* ---------------- 본체 ---------------- */

type Mode =
  | { kind: 'none' }
  | { kind: 'choice' }
  | { kind: 'step'; line: number }
  | { kind: 'topic'; topic: Topic; page: number }
  | { kind: 'hint'; hint: Hint; line: number }
  | { kind: 'confirmSkip' };

export class Tutorial {
  private box: HTMLElement;
  private mode: Mode = { kind: 'none' };
  private topicQueue: Topic[] = [];
  private typing = 0;
  private glowing: Element | null = null;
  private readonly cel = new Celebrations();
  private startedAt = Date.now();

  constructor(
    private sim: MacroSim,
    tools: Tools,
    private announce: (text: string) => void,
  ) {
    this.box = document.createElement('div');
    this.box.id = 'guide';
    this.box.hidden = true;
    document.body.append(this.box);
    const prev = tools.onPlaced;
    tools.onPlaced = (tool, kind) => {
      prev?.(tool, kind);
      this.placed(tool, kind);
    };
    // 클릭으로 끝나는 단계(도시 정보·대륙 지도).
    document.addEventListener(
      'click',
      (e) => {
        const s = this.state;
        if (!s || s.step < 0) return;
        const d = STEPS[s.step]?.done;
        if (d && 'click' in d && (e.target as Element).closest?.(d.click)) this.advance();
      },
      true,
    );
    this.cel.onIdle = () => this.pumpTopics();
    this.addMenuButtons();
  }

  private get state(): TutorialState | undefined {
    return this.sim.state.tutorial;
  }

  private save(next: TutorialState): void {
    this.sim.state.tutorial = next;
    this.sim.onMacroChange?.();
  }

  private patch(p: Partial<TutorialState>): TutorialState {
    const s = this.state ?? { step: -1, paid: [], seen: [] };
    const next = { ...s, ...p };
    this.save(next);
    return next;
  }

  /** 처음 들어왔을 때 부른다. */
  start(): void {
    const level = this.sim.cityLevel;
    const s = this.state;
    if (!s) {
      // 이미 키워 둔 도시는 지금 레벨까지의 안내를 본 것으로 친다(한꺼번에 쏟아지지 않게).
      const seen = level > 1 ? TOPICS.filter((t) => topicLevel(t) <= level).map((t) => t.id) : [];
      this.save({ step: 0, paid: [], seen, lastLevel: level, events: [], hints: [] });
      if (this.sim.stats.population > 0 || level > 1) {
        // 이미 시작한 도시: 튜토리얼을 고르게만 하고 연출은 건너뛴다.
        this.patch({
          events: [
            'firstResident',
            ...MILESTONES.filter((m) => m <= this.sim.stats.population).map((m) => `pop${m}`),
          ],
        });
      }
      this.showChoice();
      return;
    }
    if (s.lastLevel === undefined) this.patch({ lastLevel: level });
    if (s.step >= 0) this.showStep(0);
  }

  /* ---------- 대화창 ---------- */

  private render(opts: {
    mood: Mood;
    head: string;
    text: string;
    extra?: string;
    buttons: Array<{ label: string; act: () => void; primary?: boolean }>;
    compact?: boolean;
    center?: boolean;
  }): void {
    window.clearInterval(this.typing);
    this.box.className = `${opts.compact ? 'compact' : ''} ${opts.center ? 'center' : ''}`.trim();
    this.box.innerHTML = `
      <div class="g-face">${portraitSvg(opts.mood)}</div>
      <div class="g-main">
        <div class="g-head"><b>${GUIDE_NAME}</b><span class="g-sub"></span></div>
        <div class="g-text" aria-live="polite"></div>
        <div class="g-extra">${opts.extra ?? ''}</div>
        <div class="g-actions"></div>
      </div>`;
    this.box.querySelector('.g-sub')!.textContent = opts.head;
    const textEl = this.box.querySelector<HTMLElement>('.g-text')!;
    const full = opts.text;
    let i = 0;
    const finish = () => {
      window.clearInterval(this.typing);
      textEl.textContent = full;
      this.box.classList.add('typed');
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) finish();
    else {
      textEl.textContent = '';
      this.typing = window.setInterval(() => {
        i += 2;
        textEl.textContent = full.slice(0, i);
        if (i >= full.length) finish();
      }, 28);
    }
    textEl.onclick = finish;
    const actions = this.box.querySelector('.g-actions')!;
    for (const b of opts.buttons) {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = b.label;
      if (b.primary) el.className = 'primary';
      el.onclick = (e) => {
        e.stopPropagation();
        if (this.box.hidden || !el.isConnected) return;
        if (b.primary && !this.box.classList.contains('typed')) {
          finish();
          return;
        }
        b.act();
      };
      actions.append(el);
    }
    this.box.hidden = false;
  }

  private hide(): void {
    window.clearInterval(this.typing);
    this.box.hidden = true;
    this.mode = { kind: 'none' };
    this.setGlow(null);
  }

  private setGlow(sel: string | null): void {
    this.glowing?.classList.remove('guide-glow');
    this.glowing = sel ? document.querySelector(sel) : null;
    this.glowing?.classList.add('guide-glow');
  }

  /* ---------- 첫 튜토리얼 ---------- */

  private remainingPay(fromStep: number): number {
    const s = this.state;
    let sum = 0;
    STEPS.forEach((st, i) => {
      if (st.pay && i >= fromStep && !s?.paid.includes(i)) sum += st.pay;
    });
    return sum;
  }

  private showChoice(): void {
    this.mode = { kind: 'choice' };
    this.render({
      mood: 'smile',
      head: '처음 오셨구먼',
      text: '어서오게나! 당신을 기다리고 있었네! 도시 세우는 법을 같이 해 보겠나?',
      extra:
        '<div class="g-why">지어 보는 단계는 영감이 돈을 대 줍니다. 건너뛰면 지원금을 한 번에 받습니다.</div>',
      center: true,
      buttons: [
        { label: '혼자 해 보기', act: () => this.skip(0) },
        { label: '함께 시작하기', primary: true, act: () => this.goto(0) },
      ],
    });
  }

  private goto(step: number): void {
    if (step >= STEPS.length) {
      this.finish();
      return;
    }
    const s = this.state ?? { step: 0, paid: [], seen: [] };
    const next: TutorialState = { ...s, step };
    const pay = STEPS[step].pay;
    let paidNow = 0;
    if (pay && !next.paid.includes(step)) {
      next.paid = [...next.paid, step];
      this.sim.adjustMoney(pay);
      paidNow = pay;
    }
    this.save(next);
    this.showStep(0, paidNow);
  }

  private showStep(line: number, paidNow = 0): void {
    const s = this.state;
    if (!s || s.step < 0) return;
    const step = STEPS[s.step];
    // 이미 끝난 조건(예: 이미 주민이 있음)이면 바로 다음으로.
    if (line === 0 && step.done && 'check' in step.done && step.done.check(this.sim)) {
      this.goto(s.step + 1);
      return;
    }
    this.mode = { kind: 'step', line };
    const last = line >= step.lines.length - 1;
    const head = `${s.step + 1}/${STEPS.length} · ${step.title}`;
    let extra = '';
    if (paidNow && line === 0)
      extra += `<div class="g-pay">💰 ${formatMoney(paidNow, true)} 받았습니다</div>`;
    if (last && step.why) extra += `<div class="g-why">${step.why}</div>`;
    if (last && step.task) extra += `<div class="g-task">할 일 · ${step.task}</div>`;
    const buttons: Array<{ label: string; act: () => void; primary?: boolean }> = [
      { label: '건너뛰기', act: () => this.confirmSkip() },
    ];
    if (!last) buttons.push({ label: '다음', primary: true, act: () => this.showStep(line + 1) });
    else if (!step.task)
      buttons.push({
        label: s.step === STEPS.length - 1 ? '시작하기' : '다음',
        primary: true,
        act: () => this.advance(),
      });
    this.render({
      mood: step.mood ?? 'base',
      head,
      text: step.lines[line],
      extra,
      buttons,
      compact: last && !!step.task,
    });
    this.setGlow(last ? (step.glow ?? null) : null);
  }

  private advance(): void {
    const s = this.state;
    if (!s || s.step < 0) return;
    const title = STEPS[s.step].title;
    if (STEPS[s.step].task) this.announce(`잘했네! ${title} 완료`);
    this.goto(s.step + 1);
  }

  private confirmSkip(): void {
    const s = this.state;
    if (!s) return;
    const from = s.step;
    const rest = this.remainingPay(Math.max(0, from));
    this.mode = { kind: 'confirmSkip' };
    this.render({
      mood: 'wow',
      head: '건너뛰기',
      text: '벌써 가려는가? 바쁜 시장이구먼!',
      extra:
        rest > 0
          ? `<div class="g-why">남은 지원금 ${formatMoney(rest, true)}은 한 번에 드립니다.</div>`
          : '',
      buttons: [
        { label: '계속 배우기', act: () => this.showStep(0) },
        { label: '건너뛰기', primary: true, act: () => this.skip(from) },
      ],
    });
  }

  private skip(from: number): void {
    const rest = this.remainingPay(Math.max(0, from));
    if (rest > 0) {
      this.sim.adjustMoney(rest);
      const all = STEPS.map((_, i) => i).filter((i) => STEPS[i].pay);
      this.patch({ paid: all });
      this.announce(`튜토리얼을 건너뛰었습니다 · 지원금 ${formatMoney(rest, true)} 지급`);
    } else this.announce('튜토리얼을 건너뛰었습니다 · 새 건물이 열리면 짧게 안내합니다');
    this.finish();
  }

  private finish(): void {
    this.patch({ step: -1 });
    this.hide();
    this.pumpTopics();
  }

  private placed(tool: ToolId, kind: number): void {
    const s = this.state;
    if (!s || s.step < 0) return;
    const d = STEPS[s.step].done;
    if (d && 'tool' in d && d.tool(tool, kind)) this.advance();
  }

  /* ---------- 주기 점검 (2초마다) ---------- */

  tick(): void {
    const s = this.state;
    if (!s) return;
    // 기다리는 단계
    if (s.step >= 0) {
      const d = STEPS[s.step]?.done;
      if (d && 'check' in d && d.check(this.sim) && this.mode.kind === 'step') this.advance();
    }
    this.checkLevel();
    this.checkEvents();
    if (s.step < 0) {
      this.queueTopics();
      this.checkHints();
    }
  }

  private checkLevel(): void {
    const s = this.state!;
    const level = this.sim.cityLevel;
    const last = s.lastLevel ?? level;
    if (level <= last) {
      if (s.lastLevel === undefined) this.patch({ lastLevel: level });
      return;
    }
    this.patch({ lastLevel: level });
    const info = CITY_LEVELS[level - 1];
    this.cel.push({
      kind: 'big',
      ribbon: '도시 레벨 업!',
      from: last,
      to: level,
      title: info.name,
      chips: info.unlock.split(' · '),
      say: level >= 7 ? '허허, 이젠 내가 배워야겠구먼!' : '허허, 제법 도시 꼴이 나는구먼!',
    });
  }

  private checkEvents(): void {
    const s = this.state!;
    const events = s.events ?? [];
    const pop = this.sim.stats.population;
    const add: string[] = [];
    if (pop > 0 && !events.includes('firstResident')) {
      add.push('firstResident');
      this.cel.push({ kind: 'small', icon: '🏠', text: '첫 주민이 이사 왔습니다!' });
    }
    // 한꺼번에 여러 이정표를 넘었으면 가장 큰 것 하나만 띄운다.
    let top = 0;
    for (const m of MILESTONES) {
      const id = `pop${m}`;
      if (pop >= m && !events.includes(id)) {
        add.push(id);
        top = m;
      }
    }
    if (top)
      this.cel.push({
        kind: 'small',
        icon: '👥',
        text: `인구 ${top.toLocaleString('ko-KR')}명 달성!`,
      });
    if (add.length) this.patch({ events: [...events, ...add] });
  }

  /** 수도 확장 같은 큰 이벤트를 다른 곳에서 띄울 때. */
  celebrate(ribbon: string, to: number | string, title: string, say?: string): void {
    this.cel.push({ kind: 'big', ribbon, to, title, say });
  }

  private queueTopics(): void {
    const s = this.state!;
    if (s.muted) return;
    const level = this.sim.cityLevel;
    for (const t of TOPICS) {
      if (s.seen.includes(t.id) || this.topicQueue.includes(t)) continue;
      if (this.mode.kind === 'topic' && this.mode.topic === t) continue;
      const lv = topicLevel(t);
      if (lv > 1 && lv <= level) this.topicQueue.push(t);
    }
    this.pumpTopics();
  }

  private pumpTopics(): void {
    if (this.mode.kind !== 'none' || this.cel.active || !this.topicQueue.length) return;
    const s = this.state;
    if (!s || s.step >= 0) return;
    this.showTopic(this.topicQueue.shift()!, 0);
  }

  private showTopic(t: Topic, page: number): void {
    this.mode = { kind: 'topic', topic: t, page };
    const last = page >= t.pages.length - 1;
    const close = (mute: boolean, later = false) => {
      const cur = this.state!;
      if (!later) this.patch({ seen: [...cur.seen, t.id], ...(mute ? { muted: true } : {}) });
      this.hide();
      if (mute) this.topicQueue = [];
      else this.pumpTopics();
    };
    const buttons: Array<{ label: string; act: () => void; primary?: boolean }> = [];
    if (t.pages.length > 2 && !last)
      buttons.push({ label: '나중에 마저 듣기', act: () => close(false) });
    else buttons.push({ label: '안내 끄기', act: () => close(true) });
    buttons.push(
      last
        ? { label: '알겠네', primary: true, act: () => close(false) }
        : { label: '다음', primary: true, act: () => this.showTopic(t, page + 1) },
    );
    this.render({
      mood: t.mood ?? 'smile',
      head: t.pages.length > 1 ? `${t.title} · ${page + 1}/${t.pages.length}` : t.title,
      text: t.pages[page],
      buttons,
    });
  }

  private checkHints(): void {
    const s = this.state!;
    if (s.hintsOff || this.mode.kind !== 'none' || this.cel.active) return;
    // 튜토리얼 직후 바로 잔소리하지 않게 3분은 기다린다.
    if (Date.now() - this.startedAt < 180_000) return;
    const seen = s.hints ?? [];
    for (const h of HINTS) {
      if (seen.includes(h.id) || !h.test(this.sim)) continue;
      this.patch({ hints: [...seen, h.id] });
      this.showHint(h, 0);
      return;
    }
  }

  private showHint(h: Hint, line: number): void {
    this.mode = { kind: 'hint', hint: h, line };
    const last = line >= h.lines.length - 1;
    this.render({
      mood: 'worry',
      head: '잠깐, 시장',
      text: h.lines[line],
      buttons: [
        {
          label: '이런 안내 그만',
          act: () => {
            this.patch({ hintsOff: true });
            this.hide();
          },
        },
        last
          ? { label: '알겠네', primary: true, act: () => (this.hide(), this.pumpTopics()) }
          : { label: '다음', primary: true, act: () => this.showHint(h, line + 1) },
      ],
    });
  }

  /* ---------- 설정 메뉴 ---------- */

  private addMenuButtons(): void {
    const anchor = document.getElementById('btn-save');
    if (!anchor?.parentElement) return;
    const again = document.createElement('button');
    again.id = 'btn-tutorial-again';
    again.textContent = '튜토리얼 다시 보기';
    again.onclick = () => {
      this.patch({ step: 0 });
      this.showStep(0);
    };
    const on = document.createElement('button');
    on.id = 'btn-guide-on';
    on.textContent = '안내 다시 켜기';
    on.onclick = () => {
      this.patch({ muted: false, hintsOff: false });
      this.announce('새 건물·문제 상황 안내를 다시 켰습니다');
    };
    anchor.parentElement.insertBefore(again, anchor);
    anchor.parentElement.insertBefore(on, anchor);
  }
}
