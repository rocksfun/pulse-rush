import type { DailySeedInfo } from '../prng/dailySeed.ts';
import { createPrng } from '../prng/mulberry32.ts';
import { sanitizeRivalName } from './ghostCodec.ts';

export const DAILY_STORAGE_KEY = 'pulse_rush_daily_v1';
const DAILY_FETCH_TIMEOUT_MS = 2500;
const MS_PER_DAY = 86_400_000;
const MAX_STORED_DAYS = 30;

const DAILY_RIVAL_NAMES = [
  'Nova',
  'Kai',
  'Maya',
  'Orion',
  'Zara',
  'Echo',
  'Vex',
  'Lyra',
] as const;

export interface DailyProgressState {
  currentStreak: number;
  bestStreak: number;
  lastDateKey: string | null;
  scoresByDate: Record<string, number>;
}

export interface DailyLeaderboardEntry {
  rank: number;
  name: string;
  score: number;
  isPlayer: boolean;
}

export interface DailyLeaderboardResult {
  dateKey: string;
  dayNumber: number;
  label: string;
  source: 'api' | 'local';
  entries: DailyLeaderboardEntry[];
  playerBest: number;
  currentStreak: number;
  bestStreak: number;
}

function getDefaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage
      ? window.localStorage
      : null;
  } catch {
    return null;
  }
}

function hasForbiddenKeys(obj: object): boolean {
  return (
    Object.hasOwn(obj, '__proto__') ||
    Object.hasOwn(obj, 'constructor') ||
    Object.hasOwn(obj, 'prototype')
  );
}

function parseDateKeyUtcMs(dateKey: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const ms = Date.UTC(year, month, day);
  return Number.isFinite(ms) ? ms : null;
}

export function getDailyState(
  storage: Storage | null = getDefaultStorage()
): DailyProgressState {
  const empty: DailyProgressState = {
    currentStreak: 0,
    bestStreak: 0,
    lastDateKey: null,
    scoresByDate: {},
  };
  try {
    const raw = storage?.getItem(DAILY_STORAGE_KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      hasForbiddenKeys(parsed)
    ) {
      return empty;
    }
    const r = parsed as Record<string, unknown>;
    const currentStreak =
      typeof r.currentStreak === 'number' &&
      Number.isInteger(r.currentStreak) &&
      r.currentStreak >= 0
        ? r.currentStreak
        : 0;
    const bestStreak =
      typeof r.bestStreak === 'number' &&
      Number.isInteger(r.bestStreak) &&
      r.bestStreak >= 0
        ? Math.max(currentStreak, r.bestStreak)
        : currentStreak;
    const lastDateKey =
      typeof r.lastDateKey === 'string' &&
      parseDateKeyUtcMs(r.lastDateKey) !== null
        ? r.lastDateKey
        : null;

    const scoresByDate: Record<string, number> = {};
    if (
      r.scoresByDate &&
      typeof r.scoresByDate === 'object' &&
      !Array.isArray(r.scoresByDate) &&
      !hasForbiddenKeys(r.scoresByDate)
    ) {
      for (const [k, v] of Object.entries(
        r.scoresByDate as Record<string, unknown>
      )) {
        if (
          parseDateKeyUtcMs(k) !== null &&
          typeof v === 'number' &&
          Number.isFinite(v) &&
          v >= 0
        ) {
          scoresByDate[k] = Math.round(v);
        }
      }
    }

    return {
      currentStreak,
      bestStreak,
      lastDateKey,
      scoresByDate,
    };
  } catch {
    return empty;
  }
}

function writeDailyState(
  state: DailyProgressState,
  storage: Storage | null = getDefaultStorage()
): void {
  try {
    storage?.setItem(DAILY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

export function recordDailyRun(
  daily: DailySeedInfo,
  score: number,
  storage: Storage | null = getDefaultStorage()
): DailyProgressState {
  const state = getDailyState(storage);
  const safeScore = Number.isFinite(score) ? Math.max(0, Math.round(score)) : 0;
  const prevBestToday = state.scoresByDate[daily.dateKey] ?? 0;
  state.scoresByDate[daily.dateKey] = Math.max(prevBestToday, safeScore);

  if (state.lastDateKey === daily.dateKey) {
    state.currentStreak = Math.max(1, state.currentStreak);
  } else if (state.lastDateKey !== null) {
    const prevMs = parseDateKeyUtcMs(state.lastDateKey);
    const currMs = parseDateKeyUtcMs(daily.dateKey);
    if (prevMs !== null && currMs !== null) {
      const diffDays = Math.round((currMs - prevMs) / MS_PER_DAY);
      state.currentStreak = diffDays === 1 ? state.currentStreak + 1 : 1;
    } else {
      state.currentStreak = 1;
    }
  } else {
    state.currentStreak = 1;
  }

  state.bestStreak = Math.max(state.bestStreak, state.currentStreak);
  state.lastDateKey = daily.dateKey;

  const keys = Object.keys(state.scoresByDate).sort();
  if (keys.length > MAX_STORED_DAYS) {
    for (const oldKey of keys.slice(0, keys.length - MAX_STORED_DAYS)) {
      delete state.scoresByDate[oldKey];
    }
  }

  writeDailyState(state, storage);
  return state;
}

export function generateSeededDailyRivals(
  daily: DailySeedInfo
): Array<{ name: string; score: number }> {
  const rng = createPrng(`${daily.seed}:rivals`);
  const pool = [...DAILY_RIVAL_NAMES];
  const chosen: Array<{ name: string; score: number }> = [];

  for (let i = 0; i < 5 && pool.length > 0; i += 1) {
    const idx = rng.int(0, pool.length - 1);
    const name = pool.splice(idx, 1)[0]!;
    const score = rng.int(6, 34) * 100 + rng.pick([0, 25, 50, 75]);
    chosen.push({ name, score });
  }
  return chosen;
}

function rankEntries(
  rawEntries: Array<{ name: string; score: number; isPlayer: boolean }>
): DailyLeaderboardEntry[] {
  const sorted = [...rawEntries].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return sorted.map((entry, idx) => ({
    rank: idx + 1,
    name: entry.name,
    score: entry.score,
    isPlayer: entry.isPlayer,
  }));
}

export async function fetchDailyLeaderboard(
  daily: DailySeedInfo,
  apiBaseUrl: string = '',
  storage: Storage | null = getDefaultStorage(),
  fetchFn: typeof fetch | undefined = typeof fetch !== 'undefined' ? fetch : undefined
): Promise<DailyLeaderboardResult> {
  const state = getDailyState(storage);
  const playerBest = state.scoresByDate[daily.dateKey] ?? 0;
  const localRivals = generateSeededDailyRivals(daily).map((r) => ({
    name: r.name,
    score: r.score,
    isPlayer: false,
  }));

  const buildLocalResult = (): DailyLeaderboardResult => {
    const combined = [...localRivals];
    if (playerBest > 0 || state.lastDateKey === daily.dateKey) {
      combined.push({ name: 'You', score: playerBest, isPlayer: true });
    }
    return {
      dateKey: daily.dateKey,
      dayNumber: daily.dayNumber,
      label: daily.label,
      source: 'local',
      entries: rankEntries(combined),
      playerBest,
      currentStreak: state.currentStreak,
      bestStreak: state.bestStreak,
    };
  };

  const trimmedBase = apiBaseUrl.trim().replace(/\/+$/g, '');
  if (!trimmedBase || !fetchFn) {
    return buildLocalResult();
  }

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null
      ? setTimeout(() => controller.abort(), DAILY_FETCH_TIMEOUT_MS)
      : null;

  try {
    const url = `${trimmedBase}/api/leaderboard?date=${encodeURIComponent(daily.dateKey)}`;
    const res = await fetchFn(url, {
      method: 'GET',
      signal: controller?.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return buildLocalResult();
    }
    const json: unknown = await res.json();
    const list =
      Array.isArray(json)
        ? json
        : json &&
            typeof json === 'object' &&
            Array.isArray((json as Record<string, unknown>).entries)
          ? ((json as Record<string, unknown>).entries as unknown[])
          : null;

    if (!list) {
      return buildLocalResult();
    }

    const parsedApi: Array<{ name: string; score: number; isPlayer: boolean }> = [];
    for (const item of list.slice(0, 20)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const r = item as Record<string, unknown>;
      const rawName =
        typeof r.name === 'string'
          ? r.name
          : typeof r.rivalName === 'string'
            ? r.rivalName
            : null;
      const rawScore =
        typeof r.score === 'number' && Number.isFinite(r.score)
          ? Math.max(0, Math.round(r.score))
          : null;
      if (rawName && rawScore !== null) {
        parsedApi.push({
          name: sanitizeRivalName(rawName),
          score: rawScore,
          isPlayer: false,
        });
      }
    }

    if (parsedApi.length === 0) {
      return buildLocalResult();
    }

    if (playerBest > 0 || state.lastDateKey === daily.dateKey) {
      parsedApi.push({ name: 'You', score: playerBest, isPlayer: true });
    }

    return {
      dateKey: daily.dateKey,
      dayNumber: daily.dayNumber,
      label: daily.label,
      source: 'api',
      entries: rankEntries(parsedApi),
      playerBest,
      currentStreak: state.currentStreak,
      bestStreak: state.bestStreak,
    };
  } catch {
    return buildLocalResult();
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}
