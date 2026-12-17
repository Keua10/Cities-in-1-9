import { AUTO_BUILD_UNLOCK_LEVEL } from '../sim/autoBuild';
import type { ToolId } from './tools';
import { baseKind } from '../sim/config/tiers';
import { METRO_TUNNEL_COST, METRO_STATION_COST } from '../sim/metro';
import { formatMoney } from './money';
import { FACILITY_SPECS } from '../sim/facilities';
import { COST_ROAD, COST_ZONE, TERRAIN_COST } from '../sim/simConstants';
import { PIPE_COST, WATER_SPECS } from '../sim/config/water';
import { POWER_SPECS, WIRE_COST } from '../sim/config/power';
import { RUNWAY_COST, TAXIWAY_COST } from '../sim/config/transport';
import { FOOD_SPECS } from '../sim/config/food';
import {
  FAC_BARRACKS,
  FAC_OCC_TOWER,
  FAC_SCOUT_TOWER,
  FAC_TRENCH,
  MILITARY_FACILITIES,
  TRENCH_DEFENSE,
} from '../sim/config/military';
import {
  CONSUMER_SPECS,
  DIFFICULTY_NAMES,
  FAC_COAL_POWER,
  FAC_LUMBER_CAMP,
  LUMBER_OUTPUT,
  MINE_SPECS,
  RESOURCE_NAMES,
} from '../sim/config/resources';

/** 군사 6단계 시설 설명(건설 메뉴). */
const MILITARY_DETAIL: Record<number, string> = {
  51: '포탄·장비 생산 · 모든 부대 생산 시간 −30%',
  52: '기갑 생산 · 평지 돌파, 시가전·산에 약함',
  53: '시야 6청크 · 적 공군이 다가오면 공습 경보',
  54: '전투기 생산 · 제공권, 폭격기에 강함',
  55: '군함 생산 · 바다에 붙은 곳 · 있으면 땅 부대가 배로 바다를 건넘',
  56: '폭격기 생산 · 적 시설 파괴',
  57: '미사일 생산·발사(사거리 60청크) · 수도 밖에만',
  58: '8청크 안으로 날아오는 미사일 60% 요격',
  59: '그 청크를 늘 밝힘 · 빈 땅이나 내 땅에',
  61: '철·석탄·나무 → 탄약 20/일 · 탄약이 없으면 부대 공격 절반',
};

export const BUILD_CATEGORIES = [
  { id: 'zones', name: '구역', icon: 'zones', color: '#9bca80', hint: '주거 · 상업 · 공업' },
  {
    id: 'transport',
    name: '교통',
    icon: 'road',
    color: '#b1c8d9',
    hint: '도로 · 지하철 · 공항 · 항구',
  },
  { id: 'power', name: '전기', icon: 'power', color: '#e8c778', hint: '발전소 · 전선' },
  { id: 'water', name: '수도', icon: 'water', color: '#7fc6db', hint: '급수 · 하수 처리 · 배관' },
  {
    id: 'service',
    name: '공공',
    icon: 'service',
    color: '#df9b81',
    hint: '소방 · 경찰 · 의료 · 교육',
  },
  { id: 'park', name: '공원', icon: 'park', color: '#a8c87b', hint: '공원 · 체육 · 장식' },
  { id: 'environment', name: '환경', icon: 'environment', color: '#c1afa0', hint: '쓰레기 · 장의' },
  { id: 'farm', name: '농업', icon: 'farm', color: '#d9c46a', hint: '농장 · 목축 · 어업 · 저장' },
  {
    id: 'resource',
    name: '자원',
    icon: 'mine',
    color: '#c8956a',
    hint: '광산 · 탄광 · 유정 · 제철 · 정유',
  },
  {
    id: 'military',
    name: '군사',
    icon: 'shield',
    color: '#b9a0a0',
    hint: '병영 · 참호 · 점령타워',
  },
] as const;
export type BuildCategory = (typeof BUILD_CATEGORIES)[number]['id'];
export interface BuildItem {
  id: string;
  category: BuildCategory;
  tool: ToolId;
  kind?: number;
  name: string;
  cost: number;
  detail: string;
  unlock: number;
  icon: string;
}
const items: BuildItem[] = [];
function tool(category: BuildCategory, id: ToolId, name: string, cost: number, detail: string) {
  items.push({
    id,
    category,
    tool: id,
    name,
    cost,
    detail,
    unlock: 1,
    icon:
      (
        {
          zoneR: 'house',
          zoneC: 'shop',
          zoneI: 'factory',
          signalInstall: 'signal',
          signalRemove: 'signalRemove',
          metroTunnel: 'metro',
          metroStation: 'metro',
          metroErase: 'bulldoze',
          metroView: 'metro',
        } as Record<string, string>
      )[id] ?? BUILD_CATEGORIES.find((c) => c.id === category)!.icon,
  });
}
tool('zones', 'zoneR', '주거 구역', COST_ZONE, '주택이 들어서는 구역 · 도로와 공급망 필요');
tool('zones', 'zoneC', '상업 구역', COST_ZONE, '상점과 업무시설이 들어서는 구역');
tool('zones', 'zoneI', '공업 구역', COST_ZONE, '공장과 생산시설이 들어서는 구역');
tool(
  'zones',
  'autoBuild',
  '자동 건설',
  0,
  '내 땅의 빈 청크(최대 3×3)에 도로·지구·전기·상하수도·필수 시설을 한 번에 · 비용은 직접 지을 때와 같음',
);
items[items.length - 1].unlock = AUTO_BUILD_UNLOCK_LEVEL;
tool(
  'transport',
  'road',
  '도로',
  COST_ROAD,
  '시작점과 끝점을 눌러 일직선 연결 · 한 번에 최대 120칸',
);
tool(
  'transport',
  'metroTunnel',
  '지하철 터널',
  METRO_TUNNEL_COST,
  '시작점과 끝점을 눌러 일직선 연결 · 지상 건물 아래에 건설',
);
tool(
  'transport',
  'metroStation',
  '지하철역',
  METRO_STATION_COST,
  '도로 옆 빈 땅 1×1 · 지상 역과 지하 승강장 동시 설치',
);
tool('transport', 'metroView', '지하철 보기', 0, '역과 터널 연결 확인 · 역을 눌러 정보 보기');
tool(
  'transport',
  'metroErase',
  '지하철 철거',
  0,
  '선택한 역 건물·승강장·터널 제거 · 다른 시설 유지',
);
tool('transport', 'signalInstall', '신호등 설치', 0, '도로에만 설치 · 교차로는 영역 전체에 적용');
tool('transport', 'signalRemove', '신호등 제거', 0, '도로에만 적용 · 해당 교차로 자동 설치도 해제');
tool('transport', 'runway', '활주로', RUNWAY_COST, '일직선으로 설치 · 공항 등급별 최소 길이 필요');
tool('transport', 'taxiway', '유도로', TAXIWAY_COST, '공항 터미널과 활주로를 연결');
tool('power', 'wire', '전선', WIRE_COST, '건물 사이 전력 공유 · 빈 땅은 전선으로 연결');
tool('power', 'wireErase', '전선 철거', 0, '전선만 제거 · 지상 건물 보존');
tool('water', 'waterPipe', '상수도관', PIPE_COST, '급수 반경 4칸 · 하수도관과 겹쳐 깔아도 됨');
tool('water', 'sewerPipe', '하수도관', PIPE_COST, '하수 반경 4칸 · 상수도관과 겹쳐 깔아도 됨');
tool('water', 'pipeErase', '배관 철거', 0, '배관만 제거 · 지상 건물 보존');
tool(
  'environment',
  'terrainRaise',
  '지형 높이기',
  TERRAIN_COST,
  '빈 땅만 · 넓게 고칠수록 칸당 값이 가파르게 오릅니다',
);
tool(
  'environment',
  'terrainLower',
  '지형 낮추기',
  TERRAIN_COST,
  '빈 땅만 · 넓게 고칠수록 칸당 값이 가파르게 오릅니다',
);
for (const spec of FACILITY_SPECS) {
  const k = spec.kind;
  if (k === 26) {
    const entry = items.find((i) => i.tool === 'metroStation')!;
    entry.kind = k;
    entry.unlock = 1;
    continue;
  }
  if (
    (MILITARY_FACILITIES as readonly number[]).includes(k) ||
    k === FAC_OCC_TOWER ||
    k === FAC_SCOUT_TOWER
  ) {
    items.push({
      id: `facility-${k}`,
      category: 'military',
      tool: 'facility',
      kind: k,
      name: spec.name,
      cost: spec.cost,
      unlock: spec.unlockLevel,
      icon: 'shield',
      detail:
        `${spec.span}×${spec.span} · 유지 ${formatMoney(spec.upkeepPerDay)}/일 · ` +
        (k === FAC_BARRACKS
          ? '보병·공병·포병을 뽑고 훈련 · 대륙 지도 → 군대에서 징병 · 도로 필요 · 내 영토에만'
          : k === FAC_OCC_TOWER
            ? '내 영토와 맞닿은 빈 청크에 세우면 완공 1시간 뒤 그 청크가 내 땅 · 사람이 살지 않아도 됨'
            : k === FAC_TRENCH
              ? `그 청크 방어 +${Math.round(TRENCH_DEFENSE * 100)}% · 내 영토에만`
              : k === FAC_SCOUT_TOWER
                ? (MILITARY_DETAIL[k] ?? '')
                : (MILITARY_DETAIL[k] ?? '') + ' · 도로 필요 · 내 영토에만'),
    });
    continue;
  }
  const mine = MINE_SPECS[k];
  const consumer = k !== FAC_COAL_POWER ? CONSUMER_SPECS[k] : undefined;
  if (k === FAC_LUMBER_CAMP) {
    items.push({
      id: `facility-${k}`,
      category: 'resource',
      tool: 'facility',
      kind: k,
      name: spec.name,
      cost: spec.cost,
      unlock: spec.unlockLevel,
      icon: 'mine',
      detail: `${spec.span}×${spec.span} · 유지 ${formatMoney(spec.upkeepPerDay)}/일 · 나무 ${LUMBER_OUTPUT}/일 · 숲에만 · 도로 필요`,
    });
    continue;
  }
  if (mine || consumer) {
    items.push({
      id: `facility-${k}`,
      category: 'resource',
      tool: 'facility',
      kind: k,
      name: spec.name,
      cost: spec.cost,
      unlock: spec.unlockLevel,
      icon: 'mine',
      detail:
        `${spec.span}×${spec.span} · 유지 ${formatMoney(spec.upkeepPerDay)}/일 · ` +
        (mine
          ? `${RESOURCE_NAMES[mine.resource]} ${mine.output}/일 · ${DIFFICULTY_NAMES.slice(0, mine.tier).join('·')} 매장지 · ${RESOURCE_NAMES[mine.resource]} 매장지 위에만`
          : consumer!.blurb) +
        ' · 도로 필요',
    });
    continue;
  }
  const food = FOOD_SPECS[k];
  if (food) {
    items.push({
      id: `facility-${k}`,
      category: 'farm',
      tool: 'facility',
      kind: k,
      name: spec.name,
      cost: spec.cost,
      unlock: spec.unlockLevel,
      icon: 'farm',
      detail:
        `${spec.span}×${spec.span} · 유지 ${formatMoney(spec.upkeepPerDay)}/일 · ` +
        (food.output ? `식량 ${food.output.toLocaleString('ko-KR')}/일 · ` : '') +
        food.blurb +
        ' · 도로 필요',
    });
    continue;
  }
  const b = baseKind(k);
  const category: BuildCategory =
    b <= 3 || b === 20
      ? 'service'
      : b <= 6 || b === 17
        ? 'park'
        : WATER_SPECS[k]
          ? 'water'
          : POWER_SPECS[k]
            ? 'power'
            : b >= 14 && b <= 16
              ? 'environment'
              : 'transport';
  const capacity = POWER_SPECS[k]?.capacity ?? WATER_SPECS[k]?.capacity ?? spec.capacity;
  items.push({
    id: `facility-${k}`,
    category,
    tool: 'facility',
    kind: k,
    name: spec.name,
    cost: spec.cost,
    unlock: spec.unlockLevel,
    icon: BUILD_CATEGORIES.find((c) => c.id === category)!.icon,
    detail:
      `${spec.span}×${spec.span} · 유지 ${formatMoney(spec.upkeepPerDay)}/일` +
      (capacity ? ` · 용량 ${capacity.toLocaleString('ko-KR')}` : '') +
      (spec.needsRoad ? ' · 도로 필요' : '') +
      (k === FAC_COAL_POWER ? ` · ${CONSUMER_SPECS[k].blurb}` : '') +
      (k === 17 ? ' · 장식용, 현재 도시 기능 없음' : '') +
      (b !== k ? ' · 2단계(대형)' : '') +
      (WATER_SPECS[k]?.needsWater || [19, 21, 22, 23].includes(k) ? ' · 수역 인접' : '') +
      ([18, 24, 25].includes(k) ? ' · 외부 활주로·유도로 연결 필요' : ''),
  });
}
export const BUILD_ITEMS: readonly BuildItem[] = items;
