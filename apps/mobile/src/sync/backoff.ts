const BASE_MS = 2000;
const MAX_MS = 5 * 60 * 1000;
const JITTER = 0.2;

/** 2 s, doubling up to 5 minutes, plus up to 20% so phones do not retry in step. */
export function backoffMs(attempts: number, random: () => number = Math.random): number {
  const base = Math.min(BASE_MS * 2 ** Math.max(0, attempts - 1), MAX_MS);
  return Math.round(base * (1 + JITTER * random()));
}
