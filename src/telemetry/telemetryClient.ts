import { SKU_CATALOG, type AdPlacement, type SkuId } from '../contracts/index.ts';
import { readViteEnv } from '../monetization/adAdapter.ts';
import { getOrCreateClientId } from '../monetization/entitlementStore.ts';

export const TELEMETRY_STORAGE_KEY = 'pulse_rush_telemetry_v1';
export const MAX_TELEMETRY_BUFFER = 200;
export const MAX_PENDING_BATCH = 100;
const FLUSH_TIMEOUT_MS = 3000;

export type TelemetryEventName =
  | 'run_start'
  | 'run_end'
  | 'share_click'
  | 'duel_accept'
  | 'ad_offer'
  | 'ad_complete'
  | 'checkout_start'
  | 'iap_success';

export const CANONICAL_TELEMETRY_EVENTS: readonly TelemetryEventName[] = [
  'run_start',
  'run_end',
  'share_click',
  'duel_accept',
  'ad_offer',
  'ad_complete',
  'checkout_start',
  'iap_success',
] as const;

export interface TelemetryEventRecord {
  event: TelemetryEventName;
  ts: number;
  clientId: string;
  sessionId: string;
  mode?: string;
  props?: Record<string, string | number | boolean>;
}

export interface TelemetryDiagnostics {
  totalRuns: number;
  runStarts: number;
  runEnds: number;
  shareClicks: number;
  duelAccepts: number;
  adOffers: number;
  adCompletes: number;
  checkoutStarts: number;
  iapSuccesses: number;
  shareRate: number;
  duelAcceptRate: number;
  kFactorProxy: number;
  estimatedNetAdRevenueUsd: number;
  iapGrossUsd: number;
  iapNetUsd: number;
  estimatedArpdau: number;
}

export interface TelemetryClientOptions {
  apiBaseUrl?: string;
  storage?: Storage | null;
  fetchFn?: typeof fetch;
  env?: {
    VITE_TELEMETRY_PIXEL_TIKTOK?: string;
    VITE_TELEMETRY_PIXEL_META?: string;
  };
  bindLifecycleFlush?: boolean;
}

const SKU_PRICE_MAP: Record<SkuId, number> = {
  ad_free_pass: SKU_CATALOG[0]!.priceUsd,
  rival_pro_bundle: SKU_CATALOG[1]!.priceUsd,
  season_pass: SKU_CATALOG[2]!.priceUsd,
  revive_tokens_15: SKU_CATALOG[3]!.priceUsd,
};

function getDefaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage
      ? window.localStorage
      : null;
  } catch {
    return null;
  }
}

function hasForbiddenOwnKeys(obj: object): boolean {
  return (
    Object.hasOwn(obj, '__proto__') ||
    Object.hasOwn(obj, 'constructor') ||
    Object.hasOwn(obj, 'prototype')
  );
}

function isValidEventName(val: unknown): val is TelemetryEventName {
  return (
    typeof val === 'string' &&
    (CANONICAL_TELEMETRY_EVENTS as readonly string[]).includes(val)
  );
}

function sanitizeProps(
  raw: Record<string, unknown> | undefined
): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || hasForbiddenOwnKeys(raw)) {
    return undefined;
  }
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'string') {
      clean[k] = v.slice(0, 120);
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      clean[k] = v;
    } else if (typeof v === 'boolean') {
      clean[k] = v;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

export class TelemetryClient {
  private readonly apiBaseUrl: string;
  private readonly storage: Storage | null;
  private readonly fetchFn?: typeof fetch;
  private readonly tiktokPixelId: string;
  private readonly metaPixelId: string;
  private readonly clientId: string;
  private readonly sessionId: string;

  private buffer: TelemetryEventRecord[];
  private pending: TelemetryEventRecord[] = [];
  private flushing = false;
  private destroyed = false;

  private readonly onPageHideBound: () => void;
  private readonly onVisibilityChangeBound: () => void;

  constructor(options: TelemetryClientOptions = {}) {
    const env = options.env ?? readViteEnv();
    this.apiBaseUrl = (options.apiBaseUrl ?? '').trim().replace(/\/+$/g, '');
    this.storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    this.fetchFn =
      options.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : undefined);
    this.tiktokPixelId = (env.VITE_TELEMETRY_PIXEL_TIKTOK ?? '').trim();
    this.metaPixelId = (env.VITE_TELEMETRY_PIXEL_META ?? '').trim();
    this.clientId = getOrCreateClientId(this.storage);
    this.sessionId = `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.buffer = this.loadBuffer();

    this.onPageHideBound = () => {
      this.sendBeaconOrFlush();
    };
    this.onVisibilityChangeBound = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.sendBeaconOrFlush();
      }
    };

    if (
      options.bindLifecycleFlush !== false &&
      typeof window !== 'undefined' &&
      typeof document !== 'undefined'
    ) {
      window.addEventListener('pagehide', this.onPageHideBound);
      document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    }
  }

  public track(
    event: TelemetryEventName,
    props?: Record<string, unknown>,
    mode?: string
  ): TelemetryEventRecord {
    const record: TelemetryEventRecord = {
      event,
      ts: Date.now(),
      clientId: this.clientId,
      sessionId: this.sessionId,
      mode: typeof mode === 'string' ? mode.slice(0, 24) : undefined,
      props: sanitizeProps(props),
    };

    this.buffer.push(record);
    if (this.buffer.length > MAX_TELEMETRY_BUFFER) {
      this.buffer = this.buffer.slice(this.buffer.length - MAX_TELEMETRY_BUFFER);
    }
    this.saveBuffer();

    if (this.apiBaseUrl !== '') {
      this.pending.push(record);
      if (this.pending.length > MAX_PENDING_BATCH) {
        this.pending = this.pending.slice(this.pending.length - MAX_PENDING_BATCH);
      }
      if (
        event === 'run_end' ||
        event === 'iap_success' ||
        this.pending.length >= 10
      ) {
        void this.flush();
      }
    }

    this.fireOptionalPixels(record);
    return record;
  }

  public getEvents(): TelemetryEventRecord[] {
    return this.buffer.map((item) => ({
      ...item,
      props: item.props ? { ...item.props } : undefined,
    }));
  }

  public getPendingCount(): number {
    return this.pending.length;
  }

  public clear(): void {
    this.buffer = [];
    this.pending = [];
    try {
      this.storage?.removeItem(TELEMETRY_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  public async flush(): Promise<boolean> {
    if (this.destroyed || this.apiBaseUrl === '' || this.pending.length === 0 || !this.fetchFn) {
      return false;
    }
    if (this.flushing) {
      return false;
    }

    this.flushing = true;
    const batch = this.pending.slice(0, 50);
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), FLUSH_TIMEOUT_MS) : null;

    try {
      const res = await this.fetchFn(`${this.apiBaseUrl}/api/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller?.signal,
        body: JSON.stringify({ events: batch }),
      });

      if (res.ok) {
        this.pending = this.pending.slice(batch.length);
        return true;
      }
      return false;
    } catch {
      // Swallow network/500 errors silently with zero console.error
      return false;
    } finally {
      if (timer !== null) clearTimeout(timer);
      this.flushing = false;
    }
  }

  public getDiagnostics(): TelemetryDiagnostics {
    let runStarts = 0;
    let runEnds = 0;
    let shareClicks = 0;
    let duelAccepts = 0;
    let adOffers = 0;
    let adCompletes = 0;
    let checkoutStarts = 0;
    let iapSuccesses = 0;
    let estimatedNetAdRevenueUsd = 0;
    let iapGrossUsd = 0;
    let iapNetUsd = 0;

    for (const ev of this.buffer) {
      switch (ev.event) {
        case 'run_start':
          runStarts += 1;
          break;
        case 'run_end':
          runEnds += 1;
          break;
        case 'share_click':
          shareClicks += 1;
          break;
        case 'duel_accept':
          duelAccepts += 1;
          break;
        case 'ad_offer':
          adOffers += 1;
          break;
        case 'ad_complete': {
          adCompletes += 1;
          const placement = ev.props?.placement as AdPlacement | undefined;
          // Conservative Web H5 eCPM estimate: $12 rewarded, $4 interstitial
          estimatedNetAdRevenueUsd +=
            placement === 'interstitial_post_run' ? 0.004 : 0.012;
          break;
        }
        case 'checkout_start':
          checkoutStarts += 1;
          break;
        case 'iap_success': {
          iapSuccesses += 1;
          const skuId = ev.props?.skuId as SkuId | undefined;
          const gross =
            skuId && Object.hasOwn(SKU_PRICE_MAP, skuId)
              ? SKU_PRICE_MAP[skuId]
              : 4.99;
          const stripeFee = gross * 0.029 + 0.3;
          iapGrossUsd += gross;
          iapNetUsd += Math.max(0, gross - stripeFee);
          break;
        }
      }
    }

    const totalRuns = runEnds;
    const shareRate = Number((shareClicks / Math.max(1, runEnds)).toFixed(4));
    const duelAcceptRate = Number((duelAccepts / Math.max(1, runStarts)).toFixed(4));
    const kFactorProxy = Number((shareRate * 1.5 + duelAcceptRate * 0.5).toFixed(4));
    const roundedAd = Number(estimatedNetAdRevenueUsd.toFixed(4));
    const roundedGross = Number(iapGrossUsd.toFixed(2));
    const roundedNet = Number(iapNetUsd.toFixed(4));
    const estimatedArpdau = Number((roundedAd + roundedNet).toFixed(4));

    return {
      totalRuns,
      runStarts,
      runEnds,
      shareClicks,
      duelAccepts,
      adOffers,
      adCompletes,
      checkoutStarts,
      iapSuccesses,
      shareRate,
      duelAcceptRate,
      kFactorProxy,
      estimatedNetAdRevenueUsd: roundedAd,
      iapGrossUsd: roundedGross,
      iapNetUsd: roundedNet,
      estimatedArpdau,
    };
  }

  public destroy(): void {
    this.destroyed = true;
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      window.removeEventListener('pagehide', this.onPageHideBound);
      document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    }
  }

  private sendBeaconOrFlush(): void {
    if (this.destroyed || this.apiBaseUrl === '' || this.pending.length === 0) {
      return;
    }
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        const batch = this.pending.slice(0, 50);
        const blob = new Blob([JSON.stringify({ events: batch })], {
          type: 'application/json',
        });
        if (navigator.sendBeacon(`${this.apiBaseUrl}/api/events`, blob)) {
          this.pending = this.pending.slice(batch.length);
          return;
        }
      }
    } catch {
      // Fallback to silent fetch flush
    }
    void this.flush();
  }

  private fireOptionalPixels(record: TelemetryEventRecord): void {
    if (typeof window === 'undefined') return;
    if (!this.tiktokPixelId && !this.metaPixelId) return;

    const win = window as unknown as {
      ttq?: { track?: (event: string, data?: Record<string, unknown>) => void };
      fbq?: (cmd: string, event: string, data?: Record<string, unknown>) => void;
    };

    try {
      if (this.tiktokPixelId && typeof win.ttq?.track === 'function') {
        win.ttq.track(record.event, record.props);
      }
    } catch {
      // Ignore pixel errors
    }

    try {
      if (this.metaPixelId && typeof win.fbq === 'function') {
        win.fbq('trackCustom', record.event, record.props);
      }
    } catch {
      // Ignore pixel errors
    }
  }

  private loadBuffer(): TelemetryEventRecord[] {
    try {
      const raw = this.storage?.getItem(TELEMETRY_STORAGE_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        this.storage?.removeItem(TELEMETRY_STORAGE_KEY);
        return [];
      }

      const valid: TelemetryEventRecord[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || hasForbiddenOwnKeys(item)) {
          continue;
        }
        const r = item as Record<string, unknown>;
        if (
          !isValidEventName(r.event) ||
          typeof r.ts !== 'number' ||
          !Number.isFinite(r.ts) ||
          typeof r.clientId !== 'string' ||
          typeof r.sessionId !== 'string'
        ) {
          continue;
        }
        valid.push({
          event: r.event,
          ts: r.ts,
          clientId: r.clientId.slice(0, 64),
          sessionId: r.sessionId.slice(0, 64),
          mode: typeof r.mode === 'string' ? r.mode.slice(0, 24) : undefined,
          props: sanitizeProps(r.props as Record<string, unknown> | undefined),
        });
      }
      return valid.slice(-MAX_TELEMETRY_BUFFER);
    } catch {
      try {
        this.storage?.removeItem(TELEMETRY_STORAGE_KEY);
      } catch {
        // Ignore
      }
      return [];
    }
  }

  private saveBuffer(): void {
    try {
      this.storage?.setItem(TELEMETRY_STORAGE_KEY, JSON.stringify(this.buffer));
    } catch {
      // Ignore storage quota errors
    }
  }
}
