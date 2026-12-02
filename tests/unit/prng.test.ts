import { describe, expect, it } from 'vitest';
import {
  createPrng,
  decodeDuelPayload,
  encodeDuelPayload,
  fnv1a32,
  getDailySeedInfo,
  parseLaunchParams,
} from '../../src/prng/index.ts';

describe('prng', () => {
  it('hashes strings deterministically into unsigned 32-bit integers via fnv1a32', () => {
    const a1 = fnv1a32('pulse-rush-seed');
    const a2 = fnv1a32('pulse-rush-seed');
    const b = fnv1a32('pulse-rush-seee');

    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
    expect(Number.isInteger(a1)).toBe(true);
    expect(a1).toBeGreaterThanOrEqual(0);
    expect(a1).toBeLessThanOrEqual(0xffffffff);
  });

  it('generates identical deterministic sequences for identical seeds', () => {
    const p1 = createPrng('daily:2026-12-01');
    const p2 = createPrng('daily:2026-12-01');
    const p3 = createPrng('daily:2026-12-02');

    const seq1 = Array.from({ length: 20 }, () => p1.next());
    const seq2 = Array.from({ length: 20 }, () => p2.next());
    const seq3 = Array.from({ length: 20 }, () => p3.next());

    expect(seq1).toEqual(seq2);
    expect(seq1).not.toEqual(seq3);

    for (const v of seq1) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('respects range, inclusive int bounds, and pick', () => {
    const rng = createPrng(42);
    for (let i = 0; i < 50; i += 1) {
      const r = rng.range(10, 20);
      expect(r).toBeGreaterThanOrEqual(10);
      expect(r).toBeLessThan(20);

      const n = rng.int(1, 3);
      expect([1, 2, 3]).toContain(n);
    }

    const picked = rng.pick(['a', 'b', 'c'] as const);
    expect(['a', 'b', 'c']).toContain(picked);
  });

  it('computes UTC DAILY #N consistently across UTC boundaries', () => {
    const beforeMidnight = new Date('2026-12-01T23:59:59.999Z');
    const afterMidnight = new Date('2026-12-02T00:00:00.000Z');

    const d1 = getDailySeedInfo(beforeMidnight);
    const d2 = getDailySeedInfo(afterMidnight);

    expect(d1.dateKey).toBe('2026-12-01');
    expect(d1.dayNumber).toBe(2);
    expect(d1.seed).toBe('daily:2026-12-01');
    expect(d1.label).toBe('DAILY #2');

    expect(d2.dateKey).toBe('2026-12-02');
    expect(d2.dayNumber).toBe(d1.dayNumber + 1);
    expect(d2.seed).toBe('daily:2026-12-02');
    expect(d2.label).toBe('DAILY #3');
  });

  it('parses URL launch modes including valid and malformed duel payloads safely', () => {
    const now = new Date('2026-12-01T12:00:00Z');

    const def = parseLaunchParams('', now);
    expect(def.mode).toBe('classic');
    expect(def.seed).toBeUndefined();
    expect(def.duelInvalid).toBe(false);

    const daily = parseLaunchParams('?mode=daily&monetization=sandbox', now);
    expect(daily.mode).toBe('daily');
    expect(daily.seed).toBe('daily:2026-12-01');
    expect(daily.forceSandbox).toBe(true);

    const customSeed = parseLaunchParams('?seed=arcade-99', now);
    expect(customSeed.mode).toBe('classic');
    expect(customSeed.seed).toBe('arcade-99');

    const encoded = encodeDuelPayload({
      v: 1,
      seed: 'daily:2026-12-01',
      rivalName: 'Nova',
      rivalScore: 1450,
      checkpoints: [115, 118, 120],
    });
    expect(decodeDuelPayload(encoded)?.rivalName).toBe('Nova');

    const duel = parseLaunchParams(`?duel=${encoded}`, now);
    expect(duel.mode).toBe('duel');
    expect(duel.seed).toBe('daily:2026-12-01');
    expect(duel.duel?.rivalScore).toBe(1450);
    expect(duel.duelInvalid).toBe(false);

    const malformed = parseLaunchParams('?duel=%%%not_base64url%%%', now);
    expect(malformed.mode).toBe('classic');
    expect(malformed.duel).toBeUndefined();
    expect(malformed.duelInvalid).toBe(true);
  });

  it('hardens decodeDuelPayload against malformed, oversized, prototype-polluting, and XSS payloads', () => {
    const encodeRaw = (str: string): string => {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    };

    // Empty checkpoints [] MUST remain valid (T2-38)
    const emptyCheckpoints = encodeDuelPayload({
      v: 1,
      seed: 'daily:2026-12-01',
      rivalName: 'CleanRival',
      rivalScore: 0,
      checkpoints: [],
    });
    expect(decodeDuelPayload(emptyCheckpoints)).toEqual({
      v: 1,
      seed: 'daily:2026-12-01',
      rivalName: 'CleanRival',
      rivalScore: 0,
      checkpoints: [],
    });

    // Reject non-base64url chars, invalid length, truncated UTF-8
    expect(decodeDuelPayload('abc$def')).toBeNull();
    expect(decodeDuelPayload('a')).toBeNull();
    // 0xFF 0xFE invalid UTF-8 bytes in base64url: '//4'
    expect(decodeDuelPayload('__4')).toBeNull();

    // Reject array root, wrong version, missing keys, prototype pollution
    expect(decodeDuelPayload(encodeRaw('[1,2,3]'))).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 2,
            seed: 's',
            rivalName: 'A',
            rivalScore: 100,
            checkpoints: [],
          })
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          '{"v":1,"seed":"s","rivalName":"A","rivalScore":100,"checkpoints":[],"__proto__":{"polluted":true}}'
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          '{"v":1,"seed":"s","rivalName":"A","rivalScore":100,"checkpoints":[],"constructor":{"x":1}}'
        )
      )
    ).toBeNull();

    // Reject negative/float/huge rivalScore and checkpoints
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: 'A',
            rivalScore: -1,
            checkpoints: [],
          })
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: 'A',
            rivalScore: 10.5,
            checkpoints: [],
          })
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: 'A',
            rivalScore: 10_000_001,
            checkpoints: [],
          })
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: 'A',
            rivalScore: 100,
            checkpoints: [-5],
          })
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: 'A',
            rivalScore: 100,
            checkpoints: [12.3],
          })
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: 'A',
            rivalScore: 100,
            checkpoints: [100_001],
          })
        )
      )
    ).toBeNull();

    // Reject > 1200 checkpoints
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: 'A',
            rivalScore: 100,
            checkpoints: new Array(1201).fill(10),
          })
        )
      )
    ).toBeNull();

    // Reject XSS / control chars / bidi overrides in rivalName or seed
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: '<img src=x onerror=alert(1)>',
            rivalScore: 100,
            checkpoints: [],
          })
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 'bad\u202Eseed',
            rivalName: 'Nova',
            rivalScore: 100,
            checkpoints: [],
          })
        )
      )
    ).toBeNull();
    expect(
      decodeDuelPayload(
        encodeRaw(
          JSON.stringify({
            v: 1,
            seed: 's',
            rivalName: 'Nova\u0007',
            rivalScore: 100,
            checkpoints: [],
          })
        )
      )
    ).toBeNull();

    // Oversized & XSS ?seed= sanitized cleanly in parseLaunchParams
    const now = new Date('2026-12-01T12:00:00Z');
    const longSeed = parseLaunchParams(`?seed=${'S'.repeat(10240)}`, now);
    expect(longSeed.seed?.length).toBe(64);
    const xssSeed = parseLaunchParams('?seed=<script>alert(1)</script>', now);
    expect(xssSeed.seed).not.toContain('<');
    expect(xssSeed.seed).not.toContain('>');
  });
});
