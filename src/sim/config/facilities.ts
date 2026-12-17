/* Facility balance table. Existing IDs 0~20 stay in place; transport upgrades append at 21~25,
 * the subway station is 26, food production (config/food.ts) appends at 27~35, and resources
 * (config/resources.ts: mines 36~44, steel mill 45, refinery 46, coal power 47) and military
 * (config/military.ts: barracks 48, trench 49) append after. */

export const FACILITY_SPAN: readonly number[] = [
  2, 2, 3, 3, 1, 2, 3, 2, 2, 2, 3, 2, 3, 3, 3, 2, 3, 1, 3, 3, 3, 3, 5, 7, 5, 7, 1, 5, 3, 3, 5, 3, 3,
  2, 2, 3, 3, 3, 3, 5, 5, 5, 7, 7, 7, 5, 5, 5, 5, 1, 2,
  // 군사 6단계 51~58
  3, 5, 2, 7, 7, 7, 7, 2,
  // 피드백 1차 59~61: 정찰타워·벌목장·탄약 공장
  1, 3, 3,
  // 피드백 2차 62~74: 2단계(대형) 시설 — config/tiers.ts
  4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
  // 75 정화조(하천 없이 쓰는 작은 하수 시설)
  2,
];

export const FACILITY_NAMES: readonly string[] = [
  '소방서',
  '경찰서',
  '병원',
  '학교',
  '소공원',
  '공원',
  '체육시설',
  '지하수 펌프',
  '하천 취수장',
  '직접 방류구',
  '하수처리장',
  '풍력 발전소',
  '가스 발전소',
  '태양광 발전소',
  '쓰레기 소각시설',
  '화장시설',
  '공동묘지',
  '통신탑',
  '소형 공항',
  '소형 여객항',
  '교도소',
  '소형 화물항',
  '중형 복합항',
  '대형 복합항',
  '중형 공항',
  '대형 공항',
  '지하철역',
  '곡물 농장',
  '채소 농장',
  '과수원',
  '목장',
  '양계장',
  '온실 단지',
  '어업 기지',
  '곡물 창고',
  '식품 가공 공장',
  '철광산',
  '탄광',
  '유정',
  '철광산 2단계',
  '탄광 2단계',
  '유정 2단계',
  '철광산 3단계',
  '탄광 3단계',
  '유정 3단계',
  '제철소',
  '정유소',
  '석탄 화력 발전소',
  '병영',
  '참호·벙커',
  '점령타워',
  '군수 공장',
  '전차 공장',
  '레이더',
  '군사 공항(기본)',
  '해군 기지',
  '군사 공항(중간)',
  '미사일 기지',
  '미사일 방어',
  '정찰타워',
  '벌목장',
  '탄약 공장',
  '대형 소방서',
  '경찰청',
  '종합병원',
  '대학교',
  '대형 소각장',
  '대형 화장장',
  '추모공원',
  '광역 교도소',
  '대형 취수장',
  '대형 하수처리장',
  '풍력 단지',
  '복합화력 발전소',
  '대형 태양광 단지',
  '정화조',
];

/**
 * 건설비(만 원). 2026-12-17: 기본 공공시설·기반시설을 절반~3분의 1로 내림(게임 템포).
 * 순서는 현실대로 유지: 병원 > 학교 > 소방 > 경찰, 대형 시설 > 기본 시설.
 */
export const FACILITY_COST: readonly number[] = [
  2_500, 2_200, 4_500, 3_500, 600, 4_600, 6_000, 1_500, 4_000, 1_000, 6_000, 2_500, 9_000, 11_000,
  4_000, 3_500, 1_800, 2_000, 60_000, 35_000, 12_000, 35_000, 90_000, 210_000, 150_000, 360_000,
  9_000, 9_000, 4_000, 5_500, 11_000, 6_000, 16_000, 7_000, 3_500, 14_000, 6_000, 5_000, 8_000,
  18_000, 15_000, 22_000, 45_000, 38_000, 55_000, 30_000, 34_000, 24_000, 3_000, 200, 20_000, 8_000,
  20_000, 6_000, 40_000, 60_000, 90_000, 150_000, 120_000, 600, 4_000, 12_000, 7_000, 6_500, 15_000,
  12_000, 14_000, 9_000, 5_000, 35_000, 12_000, 18_000, 8_000, 26_000, 31_000, 1_200,
];

export const FACILITY_UPKEEP_PER_DAY: readonly number[] = [
  170, 160, 240, 300, 15, 110, 135, 90, 180, 50, 240, 100, 650, 180, 280, 140, 70, 0, 950, 600, 420,
  600, 1_600, 4_200, 2_400, 6_200, 0, 120, 60, 70, 150, 110, 260, 90, 25, 200, 120, 100, 150, 260,
  220, 320, 520, 450, 650, 400, 450, 550, 80, 5, 200, 150, 300, 100, 600, 800, 1_200, 2_000, 1_500,
  10, 60, 250, 480, 450, 700, 850, 780, 400, 200, 1_200, 520, 700, 290, 1_800, 520, 40,
];

/** Road-BFS range for service facilities; transport hubs have no service field. */
export const FACILITY_RANGE: readonly number[] = [
  40, 34, 55, 30, 8, 16, 14, 0, 0, 0, 0, 0, 0, 0, 64, 64, 64, 0, 0, 0, 34, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  40, 34, 55, 30, 64, 64, 64, 34, 0, 0, 0, 0, 0, 0,
];

export const FACILITY_NEEDS_ROAD: readonly boolean[] = [
  true,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];

/** Service capacities. Transport hubs deliberately use zero: their effects live in TransportSystem. */
export const FACILITY_CAPACITY: readonly number[] = [
  220, 3_000, 5_000, 2_500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10_000, 6_000, 5_000, 0, 0, 0, 1_200, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 700, 10_000, 16_000, 8_000, 32_000, 19_000, 16_000, 4_000, 0, 0, 0, 0, 0, 0,
];

export const FACILITY_CAPACITY_IS_BUILDINGS: readonly boolean[] = [
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
];

export const OVERLOAD_SLOPE = 0.8;

/**
 * 시설 부하를 갱신할 때 **직전 부하에서 목표 부하 쪽으로 움직이는 비율** (수정사항 7).
 *
 * 1.0(= 즉시 대입)이 기본이었는데, 그 값에서는 품질이 한 평가 늦게 반영되는
 * 구조와 맞물려 2주기 진동이 생긴다.
 *
 *   입주 높음 -> 부하 높음 -> 품질 낮음 -> 입주 낮음 -> 부하 낮음 -> 품질 높음 -> ...
 *
 * 실제로 같은 도시의 입주율이 평가마다 48% 와 95% 를 오갔다. 비율을 1 보다
 * 작게 두면 되먹임 이득이 1 아래로 내려가 진동이 스스로 잦아든다.
 */
export const LOAD_SMOOTH = 0.3;

export const FACILITY_STRENGTH: readonly number[] = [
  0, 0, 0, 0, 0.65, 1.5, 1.6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

export const SERVICE_WEIGHT: readonly (readonly number[])[] = [
  [0.1, 0.12, 0.16],
  [0.14, 0.16, 0.06],
  [0.16, 0.06, 0.04],
  [0.18, 0.02, 0.0],
];

export const TIER_SERVICE_MUL: readonly number[] = [0.7, 1.0, 1.35];
export const SERVICE_PENALTY_MAX = 0.45;
export const SERVICE_GRACE_POP = 400;
export const SERVICE_FULL_POP = 2_000;
/**
 * grace 를 직전 평가값에서 목표값 쪽으로 움직이는 비율 (수정사항 7).
 *
 * grace 는 인구의 함수이고 인구는 grace 의 함수라 되먹임 고리가 닫혀 있다.
 * 1.0 이면 고리 이득이 1 을 넘어 **2주기 진동** 이 생긴다 — 같은 도시의 인구가
 * 하루 만에 1,891 명과 975 명을 오갔다. 이득을 낮추면 평형점은 그대로 둔 채
 * 진동만 잦아든다. 하강 나선의 바닥(음의 되먹임)은 그대로 남는다.
 */
export const GRACE_SMOOTH = 0.25;
export const SERVICE_FIELD_MAX_DIST = 64;

export const AMENITY_NEED_BY_TIER: readonly number[] = [0.35, 0.9, 1.8];
export const AMENITY_GAP_MAX = 0.24;
export const AMENITY_SURPLUS_MAX = 0.12;
export const AMENITY_HALF = 1.2;
export const ZONE_AMENITY_MUL: readonly number[] = [1.0, 0.42, 0.12];
export const AMENITY_SCORE_SCALE = 40;
export const AMENITY_FIELD_MAX_RANGE = 16;
export const NEEDS_PENALTY_MAX = 0.5;
