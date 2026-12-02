import type { EntitlementState, PurchaseResult, SkuId } from '../contracts/index.ts';
import { readViteEnv, type MonetizationMode } from './adAdapter.ts';
import { EntitlementStore, getOrCreateClientId } from './entitlementStore.ts';

export interface IapEnvironment {
  VITE_MONETIZATION_MODE?: string;
  VITE_STRIPE_PUBLISHABLE_KEY?: string;
}

export interface IAPAdapterOptions {
  store: EntitlementStore;
  forceSandbox?: boolean;
  apiBaseUrl?: string;
  env?: IapEnvironment;
  fetchFn?: typeof fetch;
  storage?: Storage | null;
  redirectToUrl?: (url: string) => void;
  onCheckoutStart?: (skuId: SkuId, mode: MonetizationMode) => void;
  onIapSuccess?: (skuId: SkuId, mode: MonetizationMode) => void;
}

export function resolveIapMode(
  forceSandbox: boolean,
  apiBaseUrl: string,
  env: IapEnvironment
): MonetizationMode {
  if (forceSandbox) return 'sandbox';
  if (env.VITE_MONETIZATION_MODE !== 'live') return 'sandbox';
  if (!env.VITE_STRIPE_PUBLISHABLE_KEY || env.VITE_STRIPE_PUBLISHABLE_KEY.trim() === '') {
    return 'sandbox';
  }
  if (apiBaseUrl.trim() === '') return 'sandbox';
  return 'live';
}

export class IAPAdapter {
  private readonly store: EntitlementStore;
  private readonly mode: MonetizationMode;
  private readonly apiBaseUrl: string;
  private readonly fetchFn?: typeof fetch;
  private readonly storage?: Storage | null;
  private readonly redirectToUrl?: (url: string) => void;
  private readonly onCheckoutStart?: (skuId: SkuId, mode: MonetizationMode) => void;
  private readonly onIapSuccess?: (skuId: SkuId, mode: MonetizationMode) => void;

  constructor(options: IAPAdapterOptions) {
    const env = options.env ?? readViteEnv();
    this.store = options.store;
    this.apiBaseUrl = (options.apiBaseUrl ?? '').trim().replace(/\/+$/g, '');
    this.mode = resolveIapMode(Boolean(options.forceSandbox), this.apiBaseUrl, env);
    this.fetchFn =
      options.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : undefined);
    this.storage = options.storage;
    this.redirectToUrl =
      options.redirectToUrl ??
      (typeof window !== 'undefined'
        ? (url: string) => {
            window.location.assign(url);
          }
        : undefined);
    this.onCheckoutStart = options.onCheckoutStart;
    this.onIapSuccess = options.onIapSuccess;
  }

  public isSandbox(): boolean {
    return this.mode === 'sandbox';
  }

  public getMode(): MonetizationMode {
    return this.mode;
  }

  public async purchaseSku(skuId: SkuId): Promise<PurchaseResult> {
    try {
      this.onCheckoutStart?.(skuId, this.mode);
    } catch {
      // Ignore telemetry failure
    }

    if (this.mode === 'sandbox') {
      const entitlements = this.store.applyPurchase(skuId);
      try {
        this.onIapSuccess?.(skuId, this.mode);
      } catch {
        // Ignore telemetry failure
      }
      return {
        success: true,
        skuId,
        entitlements,
        message: 'Sandbox checkout complete — entitlement active!',
      };
    }

    if (!this.fetchFn || !this.apiBaseUrl) {
      return {
        success: false,
        skuId,
        entitlements: this.store.getState(),
        message: 'Checkout unavailable offline',
      };
    }

    const clientId = getOrCreateClientId(this.storage);
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;

    try {
      const originUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}`
          : '';
      const res = await this.fetchFn(`${this.apiBaseUrl}/api/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller?.signal,
        body: JSON.stringify({
          skuId,
          clientId,
          successUrl: originUrl
            ? `${originUrl}?checkout=success&session_id={CHECKOUT_SESSION_ID}&sku=${encodeURIComponent(skuId)}`
            : undefined,
          cancelUrl: originUrl ? `${originUrl}?checkout=cancel` : undefined,
        }),
      });

      if (!res.ok) {
        return {
          success: false,
          skuId,
          entitlements: this.store.getState(),
          message: `Checkout failed (${res.status})`,
        };
      }

      const json = (await res.json()) as {
        ok?: boolean;
        url?: string;
        sessionId?: string;
      };

      if (json.url && typeof json.url === 'string') {
        let validRedirectUrl: URL | null = null;
        try {
          const parsed = new URL(json.url);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            validRedirectUrl = parsed;
          }
        } catch {
          validRedirectUrl = null;
        }
        if (!validRedirectUrl) {
          return {
            success: false,
            skuId,
            entitlements: this.store.getState(),
            message: 'Invalid checkout redirect URL',
          };
        }
        this.redirectToUrl?.(validRedirectUrl.toString());
        return {
          success: true,
          skuId,
          entitlements: this.store.getState(),
          message: 'Redirecting to Stripe Checkout...',
        };
      }

      return {
        success: false,
        skuId,
        entitlements: this.store.getState(),
        message: 'Invalid checkout response',
      };
    } catch {
      return {
        success: false,
        skuId,
        entitlements: this.store.getState(),
        message: 'Network error during checkout',
      };
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  public async handleCheckoutReturn(search: string): Promise<{
    status: 'none' | 'success' | 'cancel' | 'pending' | 'error';
    synced: boolean;
    entitlements: EntitlementState;
  }> {
    const normalized = search.startsWith('?') ? search : `?${search}`;
    const params = new URLSearchParams(normalized);
    const checkout = params.get('checkout');

    if (checkout === 'cancel') {
      return { status: 'cancel', synced: false, entitlements: this.store.getState() };
    }
    if (checkout !== 'success') {
      return { status: 'none', synced: false, entitlements: this.store.getState() };
    }

    if (!this.fetchFn || !this.apiBaseUrl) {
      return { status: 'pending', synced: false, entitlements: this.store.getState() };
    }

    const clientId = getOrCreateClientId(this.storage);
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;

    try {
      const res = await this.fetchFn(
        `${this.apiBaseUrl}/api/entitlements?clientId=${encodeURIComponent(clientId)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller?.signal,
        }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          ok?: boolean;
          entitlements?: Partial<Omit<EntitlementState, 'signature'>>;
        };
        if (json.ok && json.entitlements) {
          const synced = this.store.applyServerEntitlements(json.entitlements);
          const rawSku = params.get('sku') as SkuId | null;
          const durablePending =
            (rawSku === 'ad_free_pass' && !synced.adFree) ||
            (rawSku === 'rival_pro_bundle' && !synced.rivalPro) ||
            (rawSku === 'season_pass' && !synced.seasonPass);
          if (durablePending) {
            return { status: 'pending', synced: true, entitlements: synced };
          }
          if (rawSku) {
            try {
              this.onIapSuccess?.(rawSku, this.mode);
            } catch {
              // Ignore telemetry errors
            }
          }
          return { status: 'success', synced: true, entitlements: synced };
        }
      }
      return { status: 'error', synced: false, entitlements: this.store.getState() };
    } catch {
      return { status: 'error', synced: false, entitlements: this.store.getState() };
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }
}
