const MS_PER_DAY = 86_400_000;
// 2026-11-30T00:00:00Z -> 2026-12-01 is DAILY #2
export const DAILY_EPOCH_UTC_MS = Date.UTC(2026, 10, 30);

export interface DailySeedInfo {
  dateKey: string;
  dayNumber: number;
  seed: string;
  label: string;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Computes the deterministic UTC daily seed info (`DAILY #N`) independent of local timezone.
 */
export function getDailySeedInfo(date: Date = new Date()): DailySeedInfo {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const utcMidnightMs = Date.UTC(year, month, day);
  const dateKey = `${year}-${pad2(month + 1)}-${pad2(day)}`;
  const rawDays = Math.floor((utcMidnightMs - DAILY_EPOCH_UTC_MS) / MS_PER_DAY) + 1;
  const dayNumber = Math.max(1, rawDays);
  const seed = `daily:${dateKey}`;
  const label = `DAILY #${dayNumber}`;

  return {
    dateKey,
    dayNumber,
    seed,
    label,
  };
}
