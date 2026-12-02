import type { RivalGhostPayload, RunSummary } from '../contracts/types.ts';
import {
  buildDuelPayload,
  encodeDuelUrl,
  MAX_CHECKPOINTS,
  MAX_CHECKPOINT_VALUE,
  MAX_RIVAL_SCORE,
  sanitizeRivalName,
  sanitizeSeed,
} from './ghostCodec.ts';

export const RIVAL_LEDGER_STORAGE_KEY = 'pulse_rush_rival_ledger_v1';
export const MAX_RIVAL_ENTRIES = 50;
export const MAX_RECENT_DUELS = 20;

export type DuelOutcome = 'W' | 'L' | 'T';

export interface RivalRecord {
  id: string;
  rivalName: string;
  seed: string;
  rivalScore: number;
  playerBestScore: number;
  lastPlayerScore: number;
  lastPlayerCheckpoints: number[];
  wins: number;
  losses: number;
  ties: number;
  lastDelta: number;
  lastPayload: RivalGhostPayload;
  updatedAt: number;
}

export interface RecentDuelItem {
  rivalId: string;
  rivalName: string;
  seed: string;
  rivalScore: number;
  playerScore: number;
  outcome: DuelOutcome;
  delta: number;
  timestamp: number;
}

interface StoredLedger {
  v: 1;
  entries: RivalRecord[];
  recent: RecentDuelItem[];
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

function sanitizeCheckpoints(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const item of raw.slice(0, MAX_CHECKPOINTS)) {
    if (
      typeof item === 'number' &&
      Number.isInteger(item) &&
      item >= 0 &&
      item <= MAX_CHECKPOINT_VALUE
    ) {
      out.push(item);
    }
  }
  return out;
}

function sanitizePayload(raw: unknown): RivalGhostPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || hasForbiddenKeys(raw)) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.seed !== 'string' || typeof r.rivalName !== 'string') {
    return null;
  }
  const rivalScore =
    typeof r.rivalScore === 'number' && Number.isFinite(r.rivalScore)
      ? Math.max(0, Math.min(MAX_RIVAL_SCORE, Math.round(r.rivalScore)))
      : 0;
  return {
    v: 1,
    seed: sanitizeSeed(r.seed),
    rivalName: sanitizeRivalName(r.rivalName),
    rivalScore,
    checkpoints: sanitizeCheckpoints(r.checkpoints),
  };
}

function sanitizeEntry(raw: unknown): RivalRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || hasForbiddenKeys(raw)) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.rivalName !== 'string' || typeof r.seed !== 'string') return null;

  const rivalName = sanitizeRivalName(r.rivalName);
  const seed = sanitizeSeed(r.seed);
  const id =
    typeof r.id === 'string' && r.id.trim().length > 0
      ? r.id.trim().slice(0, 48)
      : rivalName.toLowerCase();

  const payload = sanitizePayload(r.lastPayload) ?? {
    v: 1 as const,
    seed,
    rivalName,
    rivalScore: 0,
    checkpoints: [],
  };

  const toNonNegInt = (val: unknown, fallback = 0): number =>
    typeof val === 'number' && Number.isFinite(val)
      ? Math.max(0, Math.round(val))
      : fallback;

  const lastDelta =
    typeof r.lastDelta === 'number' && Number.isFinite(r.lastDelta)
      ? Math.round(r.lastDelta)
      : 0;

  return {
    id,
    rivalName,
    seed,
    rivalScore: toNonNegInt(r.rivalScore, payload.rivalScore),
    playerBestScore: toNonNegInt(r.playerBestScore, 0),
    lastPlayerScore: toNonNegInt(r.lastPlayerScore, 0),
    lastPlayerCheckpoints: sanitizeCheckpoints(r.lastPlayerCheckpoints),
    wins: toNonNegInt(r.wins, 0),
    losses: toNonNegInt(r.losses, 0),
    ties: toNonNegInt(r.ties, 0),
    lastDelta,
    lastPayload: payload,
    updatedAt: toNonNegInt(r.updatedAt, 0),
  };
}

function sanitizeRecent(raw: unknown): RecentDuelItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || hasForbiddenKeys(raw)) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.rivalName !== 'string' || typeof r.seed !== 'string') return null;
  const outcome: DuelOutcome =
    r.outcome === 'W' || r.outcome === 'L' || r.outcome === 'T' ? r.outcome : 'T';
  const rivalName = sanitizeRivalName(r.rivalName);
  return {
    rivalId:
      typeof r.rivalId === 'string' && r.rivalId.trim().length > 0
        ? r.rivalId.trim().slice(0, 48)
        : rivalName.toLowerCase(),
    rivalName,
    seed: sanitizeSeed(r.seed),
    rivalScore:
      typeof r.rivalScore === 'number' && Number.isFinite(r.rivalScore)
        ? Math.max(0, Math.round(r.rivalScore))
        : 0,
    playerScore:
      typeof r.playerScore === 'number' && Number.isFinite(r.playerScore)
        ? Math.max(0, Math.round(r.playerScore))
        : 0,
    outcome,
    delta:
      typeof r.delta === 'number' && Number.isFinite(r.delta)
        ? Math.round(r.delta)
        : 0,
    timestamp:
      typeof r.timestamp === 'number' && Number.isFinite(r.timestamp)
        ? Math.max(0, Math.round(r.timestamp))
        : 0,
  };
}

export class RivalLedger {
  private readonly storage: Storage | null;
  private memoryFallback: string | null = null;

  constructor(storage: Storage | null = getDefaultStorage()) {
    this.storage = storage;
  }

  private readState(): StoredLedger {
    try {
      const raw = this.storage
        ? this.storage.getItem(RIVAL_LEDGER_STORAGE_KEY)
        : this.memoryFallback;
      if (!raw) return { v: 1, entries: [], recent: [] };
      const parsed: unknown = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        hasForbiddenKeys(parsed)
      ) {
        return { v: 1, entries: [], recent: [] };
      }
      const rec = parsed as Record<string, unknown>;
      const entries = Array.isArray(rec.entries)
        ? rec.entries
            .map(sanitizeEntry)
            .filter((e): e is RivalRecord => e !== null)
            .slice(0, MAX_RIVAL_ENTRIES)
        : [];
      const recent = Array.isArray(rec.recent)
        ? rec.recent
            .map(sanitizeRecent)
            .filter((e): e is RecentDuelItem => e !== null)
            .slice(0, MAX_RECENT_DUELS)
        : [];
      return { v: 1, entries, recent };
    } catch {
      return { v: 1, entries: [], recent: [] };
    }
  }

  private writeState(state: StoredLedger): void {
    const serialized = JSON.stringify(state);
    try {
      if (this.storage) {
        this.storage.setItem(RIVAL_LEDGER_STORAGE_KEY, serialized);
      } else {
        this.memoryFallback = serialized;
      }
    } catch {
      this.memoryFallback = serialized;
    }
  }

  public getEntries(): RivalRecord[] {
    const state = this.readState();
    return [...state.entries].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public getRecentDuels(): RecentDuelItem[] {
    const state = this.readState();
    return [...state.recent].sort((a, b) => b.timestamp - a.timestamp);
  }

  public recordDuelOutcome(
    duel: RivalGhostPayload,
    playerSummary: RunSummary
  ): RivalRecord {
    const state = this.readState();
    const cleanName = sanitizeRivalName(duel.rivalName);
    const id = cleanName.toLowerCase();
    const playerScore = Number.isFinite(playerSummary.score)
      ? Math.max(0, Math.round(playerSummary.score))
      : 0;
    const rivalScore = Number.isFinite(duel.rivalScore)
      ? Math.max(0, Math.round(duel.rivalScore))
      : 0;
    const delta = playerScore - rivalScore;
    const outcome: DuelOutcome = delta > 0 ? 'W' : delta < 0 ? 'L' : 'T';
    const now =
      Number.isFinite(playerSummary.timestamp) && playerSummary.timestamp > 0
        ? Math.round(playerSummary.timestamp)
        : Date.now();
    const cleanCheckpoints = sanitizeCheckpoints(playerSummary.checkpoints);

    const existingIdx = state.entries.findIndex((e) => e.id === id);
    const existing = existingIdx >= 0 ? state.entries[existingIdx]! : null;

    const updated: RivalRecord = {
      id,
      rivalName: cleanName,
      seed: sanitizeSeed(duel.seed),
      rivalScore,
      playerBestScore: Math.max(existing?.playerBestScore ?? 0, playerScore),
      lastPlayerScore: playerScore,
      lastPlayerCheckpoints: cleanCheckpoints,
      wins: (existing?.wins ?? 0) + (outcome === 'W' ? 1 : 0),
      losses: (existing?.losses ?? 0) + (outcome === 'L' ? 1 : 0),
      ties: (existing?.ties ?? 0) + (outcome === 'T' ? 1 : 0),
      lastDelta: delta,
      lastPayload: {
        v: 1,
        seed: sanitizeSeed(duel.seed),
        rivalName: cleanName,
        rivalScore,
        checkpoints: sanitizeCheckpoints(duel.checkpoints),
      },
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      state.entries[existingIdx] = updated;
    } else {
      state.entries.unshift(updated);
    }
    state.entries.sort((a, b) => b.updatedAt - a.updatedAt);
    if (state.entries.length > MAX_RIVAL_ENTRIES) {
      state.entries.length = MAX_RIVAL_ENTRIES;
    }

    state.recent.unshift({
      rivalId: id,
      rivalName: cleanName,
      seed: sanitizeSeed(duel.seed),
      rivalScore,
      playerScore,
      outcome,
      delta,
      timestamp: now,
    });
    if (state.recent.length > MAX_RECENT_DUELS) {
      state.recent.length = MAX_RECENT_DUELS;
    }

    this.writeState(state);
    return updated;
  }

  public buildRevengeUrl(
    entry: RivalRecord,
    playerSummary: RunSummary | null,
    baseUrl: string,
    playerName: string = 'Challenger'
  ): string {
    const useLiveSummary =
      playerSummary !== null && playerSummary.seed === entry.seed;
    const score = useLiveSummary
      ? playerSummary.score
      : entry.lastPlayerScore > 0
        ? entry.lastPlayerScore
        : entry.playerBestScore;
    const checkpoints = useLiveSummary
      ? playerSummary.checkpoints
      : entry.lastPlayerCheckpoints.length > 0
        ? entry.lastPlayerCheckpoints
        : [115, 115];

    const payload = buildDuelPayload(
      {
        seed: entry.seed,
        score,
        checkpoints,
      },
      playerName
    );
    return encodeDuelUrl(baseUrl, payload);
  }
}
