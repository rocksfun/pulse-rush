import type {
  AdPlacement,
  AdResult,
  EntitlementState,
  MonetizationHooks,
  PurchaseResult,
  SkuId,
} from '../contracts/index.ts';
import { AdAdapter, type AdEnvironment } from './adAdapter.ts';
import { EntitlementStore } from './entitlementStore.ts';
import { IAPAdapter, type IapEnvironment } from './iapAdapter.ts';

export * from './hmacSha256.ts';
export * from './entitlementStore.ts';
export * from './adAdapter.ts';
export * from './iapAdapter.ts';

export interface MonetizationTelemetrySink {
  trackAdOffer?: (placement: AdPlacement, mode: 'sandbox' | 'live') => void;
  trackAdComplete?: (result: AdResult, mode: 'sandbox' | 'live') => void;
  trackCheckoutStart?: (skuId: SkuId, mode: 'sandbox' | 'live') => void;
  trackIapSuccess?: (skuId: SkuId, mode: 'sandbox' | 'live') => void;
}

export interface MonetizationControllerOptions {
  forceSandbox?: boolean;
  apiBaseUrl?: string;
  env?: AdEnvironment & IapEnvironment;
  storage?: Storage | null;
  hmacSecret?: string;
  fetchFn?: typeof fetch;
  presentSandboxAd: (placement: AdPlacement) => Promise<AdResult>;
  openShop?: () => void;
  telemetry?: MonetizationTelemetrySink;
}

export interface MonetizationController extends MonetizationHooks {
  store: EntitlementStore;
  adAdapter: AdAdapter;
  iapAdapter: IAPAdapter;
  resetRunState: () => void;
  canOfferDoubleDaily: () => boolean;
  setActiveSkin: (skinId: string) => boolean;
  subscribe: (listener: (state: EntitlementState) => void) => () => void;
  handleCheckoutReturn: (
    search: string
  ) => Promise<{
    status: 'none' | 'success' | 'cancel' | 'pending' | 'error';
    synced: boolean;
    entitlements: EntitlementState;
  }>;
}

export function createMonetizationController(
  options: MonetizationControllerOptions
): MonetizationController {
  const store = new EntitlementStore({
    storage: options.storage,
    hmacSecret: options.hmacSecret,
  });

  const listeners = new Set<(state: EntitlementState) => void>();
  const notify = () => {
    const snap = store.getState();
    for (const fn of listeners) {
      try {
        fn(snap);
      } catch {
        // Ignore subscriber error
      }
    }
  };

  const adAdapter = new AdAdapter({
    forceSandbox: options.forceSandbox,
    env: options.env,
    presentSandboxAd: options.presentSandboxAd,
    isAdFree: () => store.getState().adFree,
    onOffer: options.telemetry?.trackAdOffer,
    onComplete: options.telemetry?.trackAdComplete,
  });

  const iapAdapter = new IAPAdapter({
    store,
    forceSandbox: options.forceSandbox,
    apiBaseUrl: options.apiBaseUrl,
    env: options.env,
    fetchFn: options.fetchFn,
    storage: options.storage,
    onCheckoutStart: options.telemetry?.trackCheckoutStart,
    onIapSuccess: options.telemetry?.trackIapSuccess,
  });

  return {
    store,
    adAdapter,
    iapAdapter,
    isSandbox: () => adAdapter.isSandbox() && iapAdapter.isSandbox(),
    getEntitlements: () => store.getState(),
    canOfferRewardedRevive: () => adAdapter.canOfferRewardedRevive(),
    canOfferDoubleDaily: () => adAdapter.canOfferDoubleDaily(),
    resetRunState: () => adAdapter.resetRunState(),
    requestAd: (placement: AdPlacement) => adAdapter.requestAd(placement),
    consumeReviveToken: () => {
      const ok = store.consumeReviveToken();
      if (ok) notify();
      return ok;
    },
    openShop: options.openShop,
    purchaseSku: async (skuId: SkuId): Promise<PurchaseResult> => {
      const res = await iapAdapter.purchaseSku(skuId);
      notify();
      return res;
    },
    shouldShowInterstitial: () =>
      adAdapter.recordRunCompletedAndShouldShowInterstitial(),
    setActiveSkin: (skinId: string) => {
      const ok = store.setActiveSkin(skinId);
      if (ok) notify();
      return ok;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    handleCheckoutReturn: async (search: string) => {
      const result = await iapAdapter.handleCheckoutReturn(search);
      notify();
      return result;
    },
  };
}
