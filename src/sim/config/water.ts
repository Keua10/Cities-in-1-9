export const PIPE_WATER = 1;
export const PIPE_REACH = 4;
export const PIPE_SEWER = 2;
export const PIPE_COST = 12;
export const PIPE_UPKEEP = 0.05;
export const WATER_GRACE_DAYS = 30;
export const WATER_RAMP_DAYS = 30;
export const DISCHARGE_RADIUS = 12;
export const FAC_GROUNDWATER = 7;
export const FAC_RIVER_PUMP = 8;
export const FAC_OUTFALL = 9;
export const FAC_TREATMENT = 10;
/**
 * 정화조. 하천이 없는 내륙 도시도 하수를 처리할 수 있게 한다.
 * 전기·하천 없이 돌지만 용량이 작고, 용량당 유지비가 하수처리장의 약 1.6배다.
 * 작은 마을은 이걸로 충분하고, 커지면 하수처리장으로 옮겨 갈 이유가 남는다.
 */
export const FAC_SEPTIC = 75;

/** 수요 단위는 주거 정원/일자리 정원 1당 1. 실제 입주율과 무관하게 산정한다. */
export const WATER_SPECS: Readonly<
  Record<
    number,
    {
      pipe: number;
      capacity: number;
      pollution: number;
      needsWater: boolean;
      /** 전기 없이 돈다(정화조). */
      passive?: boolean;
    }
  >
> = {
  [FAC_GROUNDWATER]: { pipe: PIPE_WATER, capacity: 2800, pollution: 0, needsWater: false },
  [FAC_RIVER_PUMP]: { pipe: PIPE_WATER, capacity: 11000, pollution: 0, needsWater: true },
  [FAC_OUTFALL]: { pipe: PIPE_SEWER, capacity: 4200, pollution: 1, needsWater: true },
  [FAC_TREATMENT]: { pipe: PIPE_SEWER, capacity: 14000, pollution: 0.15, needsWater: true },
  // 2단계(대형, config/tiers.ts)
  70: { pipe: PIPE_WATER, capacity: 36000, pollution: 0, needsWater: true },
  71: { pipe: PIPE_SEWER, capacity: 45000, pollution: 0.1, needsWater: true },
  [FAC_SEPTIC]: {
    pipe: PIPE_SEWER,
    capacity: 1500,
    pollution: 0,
    needsWater: false,
    passive: true,
  },
};
