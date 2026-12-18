import { FAC_PRISON } from './special';
import { baseKind } from './tiers';

export const FAC_INCINERATOR = 14;
export const FAC_CREMATORIUM = 15;
export const FAC_CEMETERY = 16;

/**
 * Multi-source road-service passes. Prison is not a new police station code; it is a separate
 * facility kind that feeds the existing police service channel through serviceChannel().
 */
export const ROAD_SERVICE_KINDS = [0, 1, 2, 3, FAC_INCINERATOR, FAC_CREMATORIUM] as const;

/**
 * 거리와 상관없이 도로로 이어지기만 하면 맡는 채널(테오타운 방식: 쓰레기차가 도로망 전체를 돈다).
 * 2026-12-17 사용자 지시. 정원은 그대로라, 쓰레기가 늘면 시설을 더 지어야 한다.
 */
export const NETWORK_WIDE_CHANNELS: ReadonlySet<number> = new Set([FAC_INCINERATOR]);

export function isNetworkWide(kind: number): boolean {
  return NETWORK_WIDE_CHANNELS.has(serviceChannel(kind));
}

export function serviceChannel(kind: number): number {
  const b = baseKind(kind);
  if (b === FAC_CEMETERY) return FAC_CREMATORIUM;
  if (b === FAC_PRISON) return 1;
  return b;
}

export function usesServiceBudget(kind: number): boolean {
  const b = baseKind(kind);
  return b < 4 || (b >= FAC_INCINERATOR && b <= FAC_CEMETERY) || b === FAC_PRISON;
}
