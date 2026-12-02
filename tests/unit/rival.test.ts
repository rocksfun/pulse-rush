// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RivalGhostPayload, RunSummary } from '../../src/contracts/types.ts';
import {
  FIXED_DT,
  PulseSimulation,
  RAIL_LEFT,
  RAIL_RIGHT,
} from '../../src/engine/index.ts';
import { decodeDuelPayload, getDailySeedInfo } from '../../src/prng/index.ts';
import {
  buildDuelPayload,
  createGhostProvider,
  DAILY_STORAGE_KEY,
  encodeDuelUrl,
  fetchDailyLeaderboard,
  generateSeededDailyRivals,
  getDailyState,
  MAX_RIVAL_ENTRIES,
  recordDailyRun,
  RIVAL_LEDGER_STORAGE_KEY,
  RivalLedger,
  sanitizeRivalName,
} from '../../src/rival/index.ts';

function makeSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    seed: 'daily:2026-12-01',
    mode: 'duel',
    score: 1200,
    gatesCleared: 5,
    maxCombo: 3,
    perfectCount: 3,
    grazeCount: 1,
    grades: ['PERFECT', 'GOOD', 'PERFECT', 'GRAZE', 'PERFECT', 'MISS'],
    checkpoints: [115, 115, 120, 120, 125],
    timestamp: 1764547200000,
    ...overrides,
  };
}

describe('rival module (ghostCodec, ghostProvider, rivalLedger, dailyLeaderboard)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('sanitizes rival names and round-trips buildDuelPayload -> encodeDuelUrl -> decodeDuelPayload', () => {
    expect(sanitizeRivalName('  <script>Nova</script>  ')).toBe('scriptNova/script');
    expect(sanitizeRivalName('   \u202E   ')).toBe('Challenger');

    const payload = buildDuelPayload(
      makeSummary({ score: 1543.7, checkpoints: [115, 118, 121] }),
      '  Kai\u0007  '
    );
    expect(payload.rivalName).toBe('Kai');
    expect(payload.rivalScore).toBe(1544);

    const url = encodeDuelUrl('https://rocksfun.github.io/pulse-rush/', payload);
    expect(url.startsWith('https://rocksfun.github.io/pulse-rush/?duel=')).toBe(true);
    const param = new URL(url).searchParams.get('duel')!;
    expect(decodeDuelPayload(param)).toEqual(payload);
  });

  it('interpolates GhostFrame progressY, deterministic gate X, and scoreEstimate across 0.5s intervals', () => {
    const payload: RivalGhostPayload = {
      v: 1,
      seed: 'daily:2026-12-01',
      rivalName: 'Nova',
      rivalScore: 1000,
      checkpoints: [120, 120, 120, 120],
    };

    const provider = createGhostProvider(payload);
    const f0 = provider(0, 0);
    expect(f0.active).toBe(true);
    expect(f0.progressY).toBe(0);
    expect(f0.x).toBe(RAIL_LEFT);
    expect(f0.scoreEstimate).toBe(0);
    expect(f0.finished).toBe(false);

    const fMid = provider(0.25, 50);
    expect(fMid.progressY).toBeCloseTo(60, 5);
    expect(fMid.finished).toBe(false);

    const fHalf = provider(0.5, 120);
    expect(fHalf.progressY).toBeCloseTo(120, 5);

    const fEnd = provider(2.0, 400);
    expect(fEnd.active).toBe(true);
    expect(fEnd.progressY).toBe(480);
    expect(fEnd.finished).toBe(true);
    expect(fEnd.scoreEstimate).toBe(1000);

    // Verify deterministic gate baseX alignment matches PulseSimulation
    const sim = new PulseSimulation();
    sim.startRun('daily:2026-12-01', 'duel');
    for (let i = 0; i < 120; i += 1) sim.step(FIXED_DT);
    const gate0 = sim.getSnapshot().gates[0]!;
    expect(gate0.baseX).toBe(RAIL_RIGHT);

    // Empty checkpoints [] & invalid elapsedSec remain finite and safe
    const emptyProvider = createGhostProvider({
      v: 1,
      seed: 'classic-1',
      rivalName: 'Empty',
      rivalScore: 0,
      checkpoints: [],
    });
    const emptyFrame = emptyProvider(Number.NaN, 0);
    expect(emptyFrame.active).toBe(true);
    expect(emptyFrame.finished).toBe(true);
    expect(Number.isFinite(emptyFrame.x)).toBe(true);
    expect(Number.isFinite(emptyFrame.progressY)).toBe(true);
    expect(Number.isFinite(emptyFrame.scoreEstimate)).toBe(true);
  });

  it('persists W-L-T ledger, caps at MAX_RIVAL_ENTRIES, recovers from corrupt JSON, and builds valid revenge URLs', () => {
    const ledger = new RivalLedger(window.localStorage);
    const duel: RivalGhostPayload = {
      v: 1,
      seed: 'duel-seed-42',
      rivalName: 'Echo',
      rivalScore: 1000,
      checkpoints: [115, 115, 115],
    };

    // Loss
    const afterLoss = ledger.recordDuelOutcome(duel, makeSummary({ seed: duel.seed, score: 600 }));
    expect(afterLoss.wins).toBe(0);
    expect(afterLoss.losses).toBe(1);

    // Win + persistence across new instance
    ledger.recordDuelOutcome(duel, makeSummary({ seed: duel.seed, score: 1400 }));
    const reloaded = new RivalLedger(window.localStorage);
    const entries = reloaded.getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]!.wins).toBe(1);
    expect(entries[0]!.losses).toBe(1);
    expect(entries[0]!.playerBestScore).toBe(1400);
    expect(reloaded.getRecentDuels()).toHaveLength(2);

    // Revenge URL works even with null in-memory summary (post-reload scenario)
    const revengeUrl = reloaded.buildRevengeUrl(
      entries[0]!,
      null,
      'https://rocksfun.github.io/pulse-rush/'
    );
    const param = new URL(revengeUrl).searchParams.get('duel')!;
    const decodedRevenge = decodeDuelPayload(param);
    expect(decodedRevenge?.seed).toBe('duel-seed-42');
    expect(decodedRevenge?.rivalScore).toBe(1400);

    // Cap at MAX_RIVAL_ENTRIES
    for (let i = 0; i < MAX_RIVAL_ENTRIES + 5; i += 1) {
      reloaded.recordDuelOutcome(
        { ...duel, rivalName: `Rival_${i}` },
        makeSummary({ seed: duel.seed, score: 500 + i, timestamp: 1764547200000 + i })
      );
    }
    expect(reloaded.getEntries().length).toBe(MAX_RIVAL_ENTRIES);

    // Corrupt localStorage recovery
    window.localStorage.setItem(RIVAL_LEDGER_STORAGE_KEY, '{corrupt-json');
    expect(reloaded.getEntries()).toEqual([]);
  });

  it('tracks UTC daily streaks and skips network fetches when apiBaseUrl is empty, falling back cleanly on failure', async () => {
    const day1 = getDailySeedInfo(new Date('2026-12-01T10:00:00Z'));
    const day2 = getDailySeedInfo(new Date('2026-12-02T10:00:00Z'));
    const day4 = getDailySeedInfo(new Date('2026-12-04T10:00:00Z'));

    recordDailyRun(day1, 900, window.localStorage);
    expect(getDailyState(window.localStorage).currentStreak).toBe(1);

    // Same day higher score updates best without incrementing streak
    recordDailyRun(day1, 1350, window.localStorage);
    let state = getDailyState(window.localStorage);
    expect(state.currentStreak).toBe(1);
    expect(state.scoresByDate[day1.dateKey]).toBe(1350);

    // Consecutive UTC day increments streak
    recordDailyRun(day2, 1100, window.localStorage);
    state = getDailyState(window.localStorage);
    expect(state.currentStreak).toBe(2);
    expect(state.bestStreak).toBe(2);

    // Skipped day resets currentStreak to 1 while preserving bestStreak
    recordDailyRun(day4, 800, window.localStorage);
    state = getDailyState(window.localStorage);
    expect(state.currentStreak).toBe(1);
    expect(state.bestStreak).toBe(2);

    // Deterministic seeded daily rivals
    expect(generateSeededDailyRivals(day1)).toEqual(generateSeededDailyRivals(day1));

    // Empty apiBaseUrl fires ZERO fetch calls
    const fetchSpy = vi.fn();
    const localRes = await fetchDailyLeaderboard(
      day4,
      '',
      window.localStorage,
      fetchSpy as unknown as typeof fetch
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(localRes.source).toBe('local');
    expect(localRes.entries.some((e) => e.isPlayer && e.score === 800)).toBe(true);

    // Non-empty apiBaseUrl falls back cleanly on network rejection / 500
    const failingFetch = vi.fn().mockRejectedValue(new Error('network down'));
    const fallbackRes = await fetchDailyLeaderboard(
      day4,
      'https://api.example.com/',
      window.localStorage,
      failingFetch as unknown as typeof fetch
    );
    expect(failingFetch).toHaveBeenCalledTimes(1);
    expect(failingFetch.mock.calls[0]![0]).toBe(
      `https://api.example.com/api/leaderboard?date=${day4.dateKey}`
    );
    expect(fallbackRes.source).toBe('local');
    expect(fallbackRes.entries.length).toBeGreaterThanOrEqual(5);

    // Corrupt daily storage recovery
    window.localStorage.setItem(DAILY_STORAGE_KEY, 'not-json');
    expect(getDailyState(window.localStorage).currentStreak).toBe(0);
  });
});
