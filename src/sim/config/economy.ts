import { START_BOOST_INCOME } from './pace';

/**
 * 재정 밸런스: "웬만해선 적자가 나지 않고, 잘 운영하면 훨씬 잘 번다."
 *
 *  1. 이용률 연동 운영비 — 서비스·상하수도·발전 시설은 일이 없으면 운영비가 적게 든다.
 *     빈 소방서는 idleUpkeepShare(30%)만 내고, 담당 구역이 꽉 차면 100%를 낸다.
 *  2. 중앙정부 지원금 — 그래도 모자라면 정부가 메워 준다. 한도는 운영비 × grantShare
 *     + grantBase 까지라, 터무니없이 과하게 지은 도시만 적자가 난다. 전쟁 중엔 끊긴다.
 *  3. 세금 — 잘 운영한 도시가 확실히 남기도록 넉넉하게.
 *
 * 관리자 도구 "경제 밸런스"에서 계수를 바꿀 수 있다. 바꾼 값은 서버(meta/settings.economy)에
 * 저장되어 모든 도시에 적용된다. 저장되지 않는 런타임 값이라 도시 데이터는 깨지지 않는다.
 */
export interface EconomyTuning {
  /** 세금 배수. 세율 정책(기본 9%)·건물 등급별 세액과 곱해진다. */
  taxMul: number;
  /** 도로·시설·상하수관·전선 유지비 배수. */
  upkeepMul: number;
  /** 일이 하나도 없는 시설이 내는 운영비 비율(0~1). 나머지는 이용률에 비례. */
  idleUpkeepShare: number;
  /** 정부 지원금 한도 = 운영비 × grantShare + grantBase (만 원/일). */
  grantShare: number;
  grantBase: number;
  /** 남는 식량을 내다 팔 때 수입 배수. */
  foodExportMul: number;
  /** 스타트 버닝 중 세수 배수. */
  startBoostIncome: number;
}

/** 기본값. 2026-12-16: 돈이 너무 느리게 벌린다는 피드백으로 세금 1.3 → 3.0. */
export const ECONOMY_DEFAULTS: Readonly<EconomyTuning> = Object.freeze({
  taxMul: 3.0,
  upkeepMul: 1,
  idleUpkeepShare: 0.3,
  grantShare: 0.6,
  grantBase: 500,
  foodExportMul: 1,
  startBoostIncome: START_BOOST_INCOME,
});

/** 관리자 도구에 보이는 칸. 범위 밖 값은 잘라서 적용한다. */
export const ECONOMY_FIELDS: readonly {
  key: keyof EconomyTuning;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
}[] = [
  { key: 'taxMul', label: '세금 배수', hint: '클수록 세수↑', min: 0, max: 50, step: 0.1 },
  {
    key: 'upkeepMul',
    label: '유지비 배수',
    hint: '도로·시설·관·전선',
    min: 0,
    max: 10,
    step: 0.05,
  },
  {
    key: 'idleUpkeepShare',
    label: '빈 시설 운영비 비율',
    hint: '0~1, 일 없을 때',
    min: 0,
    max: 1,
    step: 0.05,
  },
  {
    key: 'grantShare',
    label: '지원금 한도 (운영비 비율)',
    hint: '적자 메움 한도',
    min: 0,
    max: 5,
    step: 0.05,
  },
  {
    key: 'grantBase',
    label: '지원금 기본액 (만 원/일)',
    hint: '한도에 더함',
    min: 0,
    max: 1_000_000,
    step: 50,
  },
  {
    key: 'foodExportMul',
    label: '식량 수출 배수',
    hint: '남는 식량 판매',
    min: 0,
    max: 20,
    step: 0.1,
  },
  {
    key: 'startBoostIncome',
    label: '스타트 버닝 수입 배수',
    hint: '처음 버닝 동안',
    min: 1,
    max: 50,
    step: 1,
  },
];

/** 지금 적용 중인 계수. 시뮬레이션이 매번 여기서 읽는다. */
export const ECONOMY: EconomyTuning = { ...ECONOMY_DEFAULTS };

/** 서버나 관리자 도구에서 받은 값을 검사해 적용한다. 빠진 칸은 기본값. */
export function applyEconomyTuning(patch?: Partial<EconomyTuning> | null): EconomyTuning {
  for (const f of ECONOMY_FIELDS) {
    const v = Number(patch?.[f.key]);
    ECONOMY[f.key] = Number.isFinite(v)
      ? Math.min(f.max, Math.max(f.min, v))
      : ECONOMY_DEFAULTS[f.key];
  }
  return { ...ECONOMY };
}

/* 예전 이름(점검 코드 호환). 기본값이라 관리자 조정은 반영되지 않는다. */
export const IDLE_UPKEEP_SHARE = ECONOMY_DEFAULTS.idleUpkeepShare;
export const GRANT_UPKEEP_SHARE = ECONOMY_DEFAULTS.grantShare;
export const GRANT_BASE = ECONOMY_DEFAULTS.grantBase;
export const TAX_MULTIPLIER = ECONOMY_DEFAULTS.taxMul;
