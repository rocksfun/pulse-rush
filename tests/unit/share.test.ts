// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunSummary } from '../../src/contracts/types.ts';
import { decodeDuelPayload } from '../../src/prng/index.ts';
import {
  buildAppUrl,
  buildWordleEmojiSummary,
  copyToClipboardWithFallback,
  shareDuelChallenge,
  shareOrDownloadCard,
} from '../../src/share/index.ts';

function makeSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    seed: 'daily:2026-12-01',
    mode: 'daily',
    score: 1450,
    gatesCleared: 7,
    maxCombo: 4,
    perfectCount: 4,
    grazeCount: 1,
    grades: [
      'PERFECT',
      'PERFECT',
      'GOOD',
      'GRAZE',
      'PERFECT',
      'GOOD',
      'PERFECT',
      'MISS',
    ],
    checkpoints: [115, 120, 125],
    timestamp: 1764547200000,
    ...overrides,
  };
}

describe('share module (urlBuilder, emojiSummary, shareActions, shareCard)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds subpath-safe URLs for root, /pulse-rush/, and trailing index.html', () => {
    expect(
      buildAppUrl(
        { duel: 'abc123' },
        { origin: 'http://127.0.0.1:4173', pathname: '/' }
      )
    ).toBe('http://127.0.0.1:4173/?duel=abc123');

    expect(
      buildAppUrl(
        { duel: 'abc123' },
        { origin: 'https://rocksfun.github.io', pathname: '/pulse-rush/' }
      )
    ).toBe('https://rocksfun.github.io/pulse-rush/?duel=abc123');

    expect(
      buildAppUrl(
        { mode: 'daily' },
        { origin: 'https://rocksfun.github.io', pathname: '/pulse-rush/index.html' }
      )
    ).toBe('https://rocksfun.github.io/pulse-rush/?mode=daily');

    expect(
      buildAppUrl(
        { duel: 'xyz' },
        { origin: 'https://example.com', pathname: '/index.html' }
      )
    ).toBe('https://example.com/?duel=xyz');
  });

  it('formats compact wrapped Wordle emoji summaries for Classic, Daily, and Duel modes', () => {
    const dailyText = buildWordleEmojiSummary(makeSummary(), 2);
    expect(dailyText).toContain('⚡ PULSE RUSH · DAILY #2');
    expect(dailyText).toContain('Score 1,450 · 7 gates · x4 max');
    expect(dailyText).toContain('🟩🟩🟦🟨🟩🟦🟩💥');

    const longGrades = new Array(28).fill('PERFECT') as RunSummary['grades'];
    const wrapped = buildWordleEmojiSummary(
      makeSummary({ mode: 'duel', grades: longGrades, rivalDelta: 250 }),
      2,
      { rivalName: 'Maya', rivalScore: 1200 },
      'https://rocksfun.github.io/pulse-rush/?duel=abc'
    );
    expect(wrapped).toContain('VS Maya (+250)');
    expect(wrapped).toContain('+4');
    expect(wrapped).toContain('https://rocksfun.github.io/pulse-rush/?duel=abc');
  });

  it('copies challenge text via clipboard or textarea fallback without throwing on permission denial', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')),
      },
      configurable: true,
    });

    // Should not reject when clipboard fails and execCommand is unavailable/false
    const ok = await copyToClipboardWithFallback('hello pulse rush');
    expect(typeof ok).toBe('boolean');

    // Valid clipboard writeText
    const writeSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeSpy },
      configurable: true,
    });

    const result = await shareDuelChallenge(makeSummary(), {
      playerName: 'Nova',
      dailyNumber: 2,
      location: { origin: 'https://rocksfun.github.io', pathname: '/pulse-rush/' },
    });
    expect(result.shared).toBe(true);
    expect(result.url).toContain('https://rocksfun.github.io/pulse-rush/?duel=');
    expect(writeSpy).toHaveBeenCalledWith(result.text);

    const param = new URL(result.url).searchParams.get('duel')!;
    expect(decodeDuelPayload(param)?.rivalName).toBe('Nova');
  });

  it('routes shareOrDownloadCard to navigator.share, handles AbortError silently, and falls back to PNG download', async () => {
    const summary = makeSummary();
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], {
      type: 'image/png',
    });

    // 1. Supported Web Share
    const shareSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'canShare', {
      value: () => true,
      configurable: true,
    });
    Object.defineProperty(navigator, 'share', {
      value: shareSpy,
      configurable: true,
    });

    const webRes = await shareOrDownloadCard(blob, summary, { dailyNumber: 2 });
    expect(webRes).toEqual({
      shared: true,
      method: 'webshare',
      filename: 'pulse-rush-card.png',
    });
    expect(shareSpy).toHaveBeenCalledTimes(1);

    // 2. User AbortError does NOT trigger fallback download
    const abortErr = new Error('User cancelled');
    abortErr.name = 'AbortError';
    Object.defineProperty(navigator, 'share', {
      value: vi.fn().mockRejectedValue(abortErr),
      configurable: true,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const abortRes = await shareOrDownloadCard(blob, summary);
    expect(abortRes.shared).toBe(false);
    expect(abortRes.method).toBe('webshare');
    expect(clickSpy).not.toHaveBeenCalled();

    // 3. Unavailable navigator.share triggers immediate PNG download
    Object.defineProperty(navigator, 'share', {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(navigator, 'canShare', {
      value: undefined,
      configurable: true,
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-card');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const dlRes = await shareOrDownloadCard(blob, summary);
    expect(dlRes).toEqual({
      shared: true,
      method: 'download',
      filename: 'pulse-rush-card.png',
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });
});
