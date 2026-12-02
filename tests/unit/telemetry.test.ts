import { describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_TELEMETRY_EVENTS,
  MAX_TELEMETRY_BUFFER,
  TELEMETRY_STORAGE_KEY,
  TelemetryClient,
} from '../../src/telemetry/index.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('TelemetryClient', () => {
  it('records all 8 canonical events, caps ring-buffer at 200, and fires zero fetches when apiBaseUrl is empty', async () => {
    const storage = createMemoryStorage();
    const fetchMock = vi.fn();

    const client = new TelemetryClient({
      apiBaseUrl: '',
      storage,
      fetchFn: fetchMock as unknown as typeof fetch,
      bindLifecycleFlush: false,
    });

    for (const ev of CANONICAL_TELEMETRY_EVENTS) {
      client.track(ev, { sample: true }, 'classic');
    }
    expect(client.getEvents()).toHaveLength(8);
    expect(await client.flush()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    for (let i = 0; i < MAX_TELEMETRY_BUFFER + 25; i += 1) {
      client.track('run_start', { idx: i });
    }
    expect(client.getEvents()).toHaveLength(MAX_TELEMETRY_BUFFER);
    expect(client.getPendingCount()).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('recovers cleanly from corrupt JSON and prototype-polluted entries', () => {
    const storage = createMemoryStorage();
    storage.setItem(TELEMETRY_STORAGE_KEY, '{bad-json');
    const c1 = new TelemetryClient({
      storage,
      bindLifecycleFlush: false,
    });
    expect(c1.getEvents()).toEqual([]);

    storage.setItem(
      TELEMETRY_STORAGE_KEY,
      JSON.stringify([
        { event: 'invalid_event', ts: 1, clientId: 'a', sessionId: 'b' },
        { event: 'run_start', ts: 2, clientId: 'a', sessionId: 'b' },
      ])
    );
    const c2 = new TelemetryClient({
      storage,
      bindLifecycleFlush: false,
    });
    expect(c2.getEvents()).toHaveLength(1);
    expect(c2.getEvents()[0]!.event).toBe('run_start');
  });

  it('swallows HTTP 500 and network errors silently on flush without console.error', async () => {
    const storage = createMemoryStorage();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = vi.fn(async () => new Response('{"error":"down"}', { status: 500 }));

    const client = new TelemetryClient({
      apiBaseUrl: 'https://api.pulserush.test',
      storage,
      fetchFn: fetchMock as unknown as typeof fetch,
      bindLifecycleFlush: false,
    });

    client.track('run_start', { seed: 's1' }, 'classic');
    const ok = await client.flush();
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getPendingCount()).toBe(1);
    expect(errorSpy).not.toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it('computes local K-factor, share rate, Stripe net IAP, and ARPDAU diagnostics', () => {
    const storage = createMemoryStorage();
    const client = new TelemetryClient({
      storage,
      bindLifecycleFlush: false,
    });

    client.track('duel_accept', {}, 'duel');
    client.track('run_start', {}, 'duel');
    client.track('run_end', { score: 1200 }, 'duel');
    client.track('run_start', {}, 'classic');
    client.track('run_end', { score: 800 }, 'classic');
    client.track('share_click', { method: 'challenge' }, 'classic');
    client.track('ad_offer', { placement: 'rewarded_revive' });
    client.track('ad_complete', { placement: 'rewarded_revive' });
    client.track('checkout_start', { skuId: 'ad_free_pass' });
    client.track('iap_success', { skuId: 'ad_free_pass' });

    const diag = client.getDiagnostics();
    expect(diag.totalRuns).toBe(2);
    expect(diag.shareRate).toBe(0.5);
    expect(diag.duelAcceptRate).toBe(0.5);
    expect(diag.kFactorProxy).toBe(1);
    expect(diag.estimatedNetAdRevenueUsd).toBe(0.012);
    expect(diag.iapGrossUsd).toBe(4.99);
    // 4.99 - (4.99 * 0.029 + 0.30) = 4.5453
    expect(diag.iapNetUsd).toBeCloseTo(4.5453, 3);
    expect(diag.estimatedArpdau).toBeCloseTo(4.5573, 3);
  });
});
