import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AdResult } from '../../src/contracts/index.ts';
import {
  AdAdapter,
  ENTITLEMENT_STORAGE_KEY,
  EntitlementStore,
  IAPAdapter,
  createMonetizationController,
  hmacSha256Hex,
  timingSafeEqual,
} from '../../src/monetization/index.ts';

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

describe('hmacSha256', () => {
  it('matches Node crypto HMAC-SHA256 RFC 4231 test vectors', () => {
    const vectors: Array<[string, string]> = [
      ['Jefe', 'what do ya want for nothing?'],
      ['\x0b'.repeat(20), 'Hi There'],
      ['long-key-'.repeat(16), '{"adFree":true,"reviveTokens":15}'],
      ['secret-utf8-🔑', 'pulse-rush-⚡'],
    ];

    for (const [key, msg] of vectors) {
      const expected = createHmac('sha256', key).update(msg, 'utf8').digest('hex');
      expect(hmacSha256Hex(key, msg)).toBe(expected);
    }
  });

  it('performs constant-time equality checks', () => {
    expect(timingSafeEqual('abcdef01', 'abcdef01')).toBe(true);
    expect(timingSafeEqual('abcdef01', 'abcdef02')).toBe(false);
    expect(timingSafeEqual('abcdef01', 'abcdef010')).toBe(false);
  });
});

describe('EntitlementStore', () => {
  it('applies exact SKU rules (+0 tokens for rival_pro_bundle & season_pass, +15 for revive_tokens_15)', () => {
    const storage = createMemoryStorage();
    const store = new EntitlementStore({ storage });

    expect(store.getState().reviveTokens).toBe(0);
    expect(store.getState().activeSkin).toBe('pulse-cyan');

    store.applyPurchase('revive_tokens_15');
    expect(store.getState().reviveTokens).toBe(15);

    const afterRival = store.applyPurchase('rival_pro_bundle');
    expect(afterRival.adFree).toBe(true);
    expect(afterRival.rivalPro).toBe(true);
    expect(afterRival.reviveTokens).toBe(15);
    expect(afterRival.unlockedSkins).toContain('pro-ghost');
    expect(afterRival.activeSkin).toBe('pro-ghost');

    const afterSeason = store.applyPurchase('season_pass');
    expect(afterSeason.adFree).toBe(true);
    expect(afterSeason.seasonPass).toBe(true);
    expect(afterSeason.reviveTokens).toBe(15);
    expect(afterSeason.unlockedSkins).toContain('neon-prism');
    expect(afterSeason.activeSkin).toBe('neon-prism');

    // Persists across reload
    const reloaded = new EntitlementStore({ storage });
    expect(reloaded.getState()).toEqual(afterSeason);
  });

  it('rejects tampered signature and purges forged string from localStorage', () => {
    const storage = createMemoryStorage();
    const store = new EntitlementStore({ storage });
    store.applyPurchase('revive_tokens_15');

    const raw = JSON.parse(storage.getItem(ENTITLEMENT_STORAGE_KEY)!) as Record<
      string,
      unknown
    >;
    raw.adFree = true;
    raw.rivalPro = true;
    raw.reviveTokens = 999;
    raw.signature = 'forged-invalid-signature-0000';
    storage.setItem(ENTITLEMENT_STORAGE_KEY, JSON.stringify(raw));

    const reloaded = new EntitlementStore({ storage });
    const state = reloaded.getState();
    expect(state.adFree).toBe(false);
    expect(state.rivalPro).toBe(false);
    expect(state.seasonPass).toBe(false);
    expect(state.reviveTokens).toBe(0);
    expect(state.activeSkin).toBe('pulse-cyan');
    expect(storage.getItem(ENTITLEMENT_STORAGE_KEY)).not.toContain(
      'forged-invalid-signature-0000'
    );
  });

  it('rejects prototype pollution and corrupt JSON in localStorage', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      ENTITLEMENT_STORAGE_KEY,
      '{"__proto__":{"polluted":true},"adFree":true,"rivalPro":false,"seasonPass":false,"reviveTokens":99,"unlockedSkins":["pulse-cyan"],"activeSkin":"pulse-cyan","signature":"abc"}'
    );
    const store1 = new EntitlementStore({ storage });
    expect(store1.getState().adFree).toBe(false);
    expect(store1.getState().reviveTokens).toBe(0);

    storage.setItem(ENTITLEMENT_STORAGE_KEY, '{corrupt_json');
    const store2 = new EntitlementStore({ storage });
    expect(store2.getState().reviveTokens).toBe(0);
  });

  it('consumes revive tokens safely and rejects when zero', () => {
    const storage = createMemoryStorage();
    const store = new EntitlementStore({ storage });
    expect(store.consumeReviveToken()).toBe(false);
    store.applyPurchase('revive_tokens_15');
    expect(store.consumeReviveToken()).toBe(true);
    expect(store.getState().reviveTokens).toBe(14);
  });
});

describe('AdAdapter & IAPAdapter', () => {
  it('enforces 3-run interstitial cooldown, Ad-Free waiver, and 1x/run rewarded caps', async () => {
    let adFree = false;
    const shown: string[] = [];
    const adapter = new AdAdapter({
      forceSandbox: true,
      isAdFree: () => adFree,
      presentSandboxAd: async (placement): Promise<AdResult> => {
        shown.push(placement);
        return { completed: true, placement, rewardGranted: true };
      },
    });

    expect(adapter.isSandbox()).toBe(true);
    expect(adapter.recordRunCompletedAndShouldShowInterstitial()).toBe(false);
    expect(adapter.recordRunCompletedAndShouldShowInterstitial()).toBe(false);
    expect(adapter.recordRunCompletedAndShouldShowInterstitial()).toBe(true);
    expect(adapter.recordRunCompletedAndShouldShowInterstitial()).toBe(false);

    // 1x/run caps
    const rev1 = await adapter.requestAd('rewarded_revive');
    const rev2 = await adapter.requestAd('rewarded_revive');
    expect(rev1.rewardGranted).toBe(true);
    expect(rev2.rewardGranted).toBe(false);

    const dd1 = await adapter.requestAd('rewarded_double_daily');
    const dd2 = await adapter.requestAd('rewarded_double_daily');
    expect(dd1.rewardGranted).toBe(true);
    expect(dd2.rewardGranted).toBe(false);

    adapter.resetRunState();
    expect(adapter.canOfferRewardedRevive()).toBe(true);
    expect(adapter.canOfferDoubleDaily()).toBe(true);

    // Ad-Free waives interstitial permanently
    adFree = true;
    expect(adapter.recordRunCompletedAndShouldShowInterstitial()).toBe(false);
    expect(adapter.recordRunCompletedAndShouldShowInterstitial()).toBe(false);
    expect(adapter.recordRunCompletedAndShouldShowInterstitial()).toBe(false);
    const waived = await adapter.requestAd('interstitial_post_run');
    expect(waived.completed).toBe(true);
    expect(shown).toEqual(['rewarded_revive', 'rewarded_double_daily']);
  });

  it('handles live AdSense H5 adBreak safely even when throwing or missing', async () => {
    const adapter = new AdAdapter({
      forceSandbox: false,
      env: {
        VITE_MONETIZATION_MODE: 'live',
        VITE_AD_CLIENT_ID: 'ca-pub-test',
        VITE_AD_PROVIDER: 'adsense_h5',
      },
      isAdFree: () => false,
      presentSandboxAd: async (placement) => ({
        completed: true,
        placement,
        rewardGranted: true,
      }),
    });

    expect(adapter.isSandbox()).toBe(false);
    // window is undefined in node test environment -> safe non-throwing result
    const res = await adapter.requestAd('rewarded_revive');
    expect(res.completed).toBe(false);
    expect(res.rewardGranted).toBe(false);
  });

  it('supports live Stripe checkout creation & return entitlement sync via fetch', async () => {
    const storage = createMemoryStorage();
    const store = new EntitlementStore({ storage });
    const redirectSpy = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/checkout')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: 'cs_test_1',
            url: 'https://checkout.stripe.com/c/pay/cs_test_1',
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          entitlements: {
            adFree: true,
            rivalPro: true,
            seasonPass: false,
            reviveTokens: 0,
            unlockedSkins: ['pulse-cyan', 'pro-ghost'],
            activeSkin: 'pro-ghost',
          },
        }),
        { status: 200 }
      );
    });

    const iap = new IAPAdapter({
      store,
      forceSandbox: false,
      apiBaseUrl: 'https://pulserush.example',
      env: {
        VITE_MONETIZATION_MODE: 'live',
        VITE_STRIPE_PUBLISHABLE_KEY: 'pk_live_123',
      },
      fetchFn: fetchMock as unknown as typeof fetch,
      storage,
      redirectToUrl: redirectSpy,
    });

    expect(iap.isSandbox()).toBe(false);
    const checkout = await iap.purchaseSku('rival_pro_bundle');
    expect(checkout.success).toBe(true);
    expect(redirectSpy).toHaveBeenCalledWith(
      'https://checkout.stripe.com/c/pay/cs_test_1'
    );

    const ret = await iap.handleCheckoutReturn(
      '?checkout=success&session_id=cs_test_1&sku=rival_pro_bundle'
    );
    expect(ret.status).toBe('success');
    expect(ret.entitlements.rivalPro).toBe(true);
    expect(ret.entitlements.adFree).toBe(true);
    expect(ret.entitlements.reviveTokens).toBe(0);
    expect(ret.entitlements.activeSkin).toBe('pro-ghost');
  });

  it('wires createMonetizationController end-to-end in sandbox mode', async () => {
    const storage = createMemoryStorage();
    const controller = createMonetizationController({
      storage,
      forceSandbox: true,
      presentSandboxAd: async (placement) => ({
        completed: true,
        placement,
        rewardGranted: true,
      }),
    });

    const res = await controller.purchaseSku?.('ad_free_pass');
    expect(res?.success).toBe(true);
    expect(res?.message).toMatch(/success|complete|unlocked|active|confirmed/i);
    expect(controller.getEntitlements().adFree).toBe(true);
    expect(controller.shouldShowInterstitial?.()).toBe(false);
  });

  it('prevents concurrent duplicate requestAd calls and stale post-reset mutation (GAP-5)', async () => {
    let resolveAd!: (res: AdResult) => void;
    let callCount = 0;
    const adapter = new AdAdapter({
      forceSandbox: true,
      isAdFree: () => false,
      presentSandboxAd: (placement) => {
        callCount += 1;
        return new Promise<AdResult>((resolve) => {
          resolveAd = resolve;
          void placement;
        });
      },
    });

    const p1 = adapter.requestAd('rewarded_revive');
    const p2 = adapter.requestAd('rewarded_revive');
    expect(callCount).toBe(1);
    const r2 = await p2;
    expect(r2.completed).toBe(false);
    expect(r2.rewardGranted).toBe(false);

    // Reset run while p1 is still pending -> new run must keep revive available even after p1 resolves
    adapter.resetRunState();
    expect(adapter.canOfferRewardedRevive()).toBe(true);

    resolveAd({ completed: true, placement: 'rewarded_revive', rewardGranted: true });
    const r1 = await p1;
    expect(r1.rewardGranted).toBe(false);
    expect(adapter.canOfferRewardedRevive()).toBe(true);

    // Concurrent double-daily in same run
    let ddCalls = 0;
    let resolveDd!: (res: AdResult) => void;
    const adapter2 = new AdAdapter({
      forceSandbox: true,
      isAdFree: () => false,
      presentSandboxAd: () => {
        ddCalls += 1;
        return new Promise<AdResult>((resolve) => {
          resolveDd = resolve;
        });
      },
    });
    const d1 = adapter2.requestAd('rewarded_double_daily');
    const d2 = adapter2.requestAd('rewarded_double_daily');
    expect(ddCalls).toBe(1);
    expect((await d2).rewardGranted).toBe(false);
    resolveDd({ completed: true, placement: 'rewarded_double_daily', rewardGranted: true });
    expect((await d1).rewardGranted).toBe(true);
    expect(adapter2.canOfferDoubleDaily()).toBe(false);
  });

  it('validates redirect URLs and avoids false activation on failed/missing backend sync (GAP-6)', async () => {
    const storage = createMemoryStorage();
    const store = new EntitlementStore({ storage });

    // No backend configured -> pending + synced:false, no false activation
    const iapNoApi = new IAPAdapter({
      store,
      forceSandbox: true,
      apiBaseUrl: '',
      storage,
    });
    const noApiRet = await iapNoApi.handleCheckoutReturn(
      '?checkout=success&sku=ad_free_pass'
    );
    expect(noApiRet.status).toBe('pending');
    expect(noApiRet.synced).toBe(false);
    expect(noApiRet.entitlements.adFree).toBe(false);

    // Unsafe javascript: redirect URL rejected
    const redirectSpy = vi.fn();
    const iapBadUrl = new IAPAdapter({
      store,
      forceSandbox: false,
      apiBaseUrl: 'https://api.example.com',
      env: {
        VITE_MONETIZATION_MODE: 'live',
        VITE_STRIPE_PUBLISHABLE_KEY: 'pk_live_123',
      },
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ ok: true, url: 'javascript:alert(1)' }),
          { status: 200 }
        )) as unknown as typeof fetch,
      storage,
      redirectToUrl: redirectSpy,
    });
    const badRedirectRes = await iapBadUrl.purchaseSku('ad_free_pass');
    expect(badRedirectRes.success).toBe(false);
    expect(redirectSpy).not.toHaveBeenCalled();

    // HTTP 500 on /api/entitlements -> error + synced:false
    const iap500 = new IAPAdapter({
      store,
      forceSandbox: false,
      apiBaseUrl: 'https://api.example.com',
      env: {
        VITE_MONETIZATION_MODE: 'live',
        VITE_STRIPE_PUBLISHABLE_KEY: 'pk_live_123',
      },
      fetchFn: (async () =>
        new Response('Server Error', { status: 500 })) as unknown as typeof fetch,
      storage,
    });
    const errRet = await iap500.handleCheckoutReturn(
      '?checkout=success&session_id=cs_1&sku=ad_free_pass'
    );
    expect(errRet.status).toBe('error');
    expect(errRet.synced).toBe(false);
    expect(errRet.entitlements.adFree).toBe(false);

    // Server returns 200 ok:true but durable SKU not yet activated -> pending
    const iapPending = new IAPAdapter({
      store,
      forceSandbox: false,
      apiBaseUrl: 'https://api.example.com',
      env: {
        VITE_MONETIZATION_MODE: 'live',
        VITE_STRIPE_PUBLISHABLE_KEY: 'pk_live_123',
      },
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            entitlements: {
              adFree: false,
              rivalPro: false,
              seasonPass: false,
              reviveTokens: 0,
              unlockedSkins: ['pulse-cyan'],
              activeSkin: 'pulse-cyan',
            },
          }),
          { status: 200 }
        )) as unknown as typeof fetch,
      storage,
    });
    const pendingRet = await iapPending.handleCheckoutReturn(
      '?checkout=success&session_id=cs_1&sku=ad_free_pass'
    );
    expect(pendingRet.status).toBe('pending');
    expect(pendingRet.synced).toBe(true);
    expect(pendingRet.entitlements.adFree).toBe(false);
  });
});
