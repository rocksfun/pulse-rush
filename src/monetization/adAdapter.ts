import type { AdPlacement, AdResult } from '../contracts/index.ts';

export type AdProviderName =
  | 'adsense_h5'
  | 'applixir'
  | 'playgama'
  | 'adsgram';

export type MonetizationMode = 'sandbox' | 'live';

export interface AdEnvironment {
  VITE_MONETIZATION_MODE?: string;
  VITE_AD_CLIENT_ID?: string;
  VITE_AD_PROVIDER?: string;
  VITE_APPLIXIR_ZONE_ID?: string;
  VITE_ADSGRAM_BLOCK_ID?: string;
}

export interface AdAdapterOptions {
  forceSandbox?: boolean;
  env?: AdEnvironment;
  presentSandboxAd: (placement: AdPlacement) => Promise<AdResult>;
  isAdFree: () => boolean;
  liveTimeoutMs?: number;
  onOffer?: (placement: AdPlacement, mode: MonetizationMode) => void;
  onComplete?: (result: AdResult, mode: MonetizationMode) => void;
}

export const INTERSTITIAL_COOLDOWN_RUNS = 3;
const DEFAULT_LIVE_AD_TIMEOUT_MS = 10_000;

export function readViteEnv(): Record<string, string | undefined> {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return meta.env ?? {};
  } catch {
    return {};
  }
}

export function resolveAdMode(
  forceSandbox: boolean,
  env: AdEnvironment
): MonetizationMode {
  if (forceSandbox) return 'sandbox';
  if (env.VITE_MONETIZATION_MODE !== 'live') return 'sandbox';
  if (!env.VITE_AD_CLIENT_ID || env.VITE_AD_CLIENT_ID.trim() === '') return 'sandbox';
  return 'live';
}

function normalizeProvider(raw?: string): AdProviderName {
  switch (raw?.trim().toLowerCase()) {
    case 'applixir':
      return 'applixir';
    case 'playgama':
      return 'playgama';
    case 'adsgram':
      return 'adsgram';
    case 'adsense_h5':
    default:
      return 'adsense_h5';
  }
}

export class AdAdapter {
  private readonly mode: MonetizationMode;
  private readonly provider: AdProviderName;
  private readonly env: AdEnvironment;
  private readonly presentSandboxAd: (placement: AdPlacement) => Promise<AdResult>;
  private readonly isAdFree: () => boolean;
  private readonly liveTimeoutMs: number;
  private readonly onOffer?: (placement: AdPlacement, mode: MonetizationMode) => void;
  private readonly onComplete?: (result: AdResult, mode: MonetizationMode) => void;

  private runsSinceInterstitial = 0;
  private rewardedReviveUsedInRun = false;
  private doubleDailyUsedInRun = false;
  private runEpoch = 0;
  private readonly inFlightKeys = new Set<string>();

  constructor(options: AdAdapterOptions) {
    this.env = options.env ?? readViteEnv();
    this.mode = resolveAdMode(Boolean(options.forceSandbox), this.env);
    this.provider = normalizeProvider(this.env.VITE_AD_PROVIDER);
    this.presentSandboxAd = options.presentSandboxAd;
    this.isAdFree = options.isAdFree;
    this.liveTimeoutMs = options.liveTimeoutMs ?? DEFAULT_LIVE_AD_TIMEOUT_MS;
    this.onOffer = options.onOffer;
    this.onComplete = options.onComplete;
  }

  public isSandbox(): boolean {
    return this.mode === 'sandbox';
  }

  public getMode(): MonetizationMode {
    return this.mode;
  }

  public getProvider(): AdProviderName {
    return this.provider;
  }

  public resetRunState(): void {
    this.runEpoch += 1;
    this.rewardedReviveUsedInRun = false;
    this.doubleDailyUsedInRun = false;
  }

  public canOfferRewardedRevive(): boolean {
    return (
      !this.rewardedReviveUsedInRun &&
      !this.inFlightKeys.has(`${this.runEpoch}:rewarded_revive`)
    );
  }

  public canOfferDoubleDaily(): boolean {
    return (
      !this.doubleDailyUsedInRun &&
      !this.inFlightKeys.has(`${this.runEpoch}:rewarded_double_daily`)
    );
  }

  public getRunsSinceInterstitial(): number {
    return this.runsSinceInterstitial;
  }

  public recordRunCompletedAndShouldShowInterstitial(): boolean {
    if (this.isAdFree()) {
      return false;
    }
    this.runsSinceInterstitial += 1;
    if (this.runsSinceInterstitial >= INTERSTITIAL_COOLDOWN_RUNS) {
      this.runsSinceInterstitial = 0;
      return true;
    }
    return false;
  }

  public async requestAd(placement: AdPlacement): Promise<AdResult> {
    if (placement === 'interstitial_post_run' && this.isAdFree()) {
      return { completed: true, placement, rewardGranted: false };
    }
    if (placement === 'rewarded_revive' && this.rewardedReviveUsedInRun) {
      return { completed: false, placement, rewardGranted: false };
    }
    if (placement === 'rewarded_double_daily' && this.doubleDailyUsedInRun) {
      return { completed: false, placement, rewardGranted: false };
    }

    const epoch = this.runEpoch;
    const flightKey = `${epoch}:${placement}`;
    if (this.inFlightKeys.has(flightKey)) {
      return { completed: false, placement, rewardGranted: false };
    }
    this.inFlightKeys.add(flightKey);

    try {
      try {
        this.onOffer?.(placement, this.mode);
      } catch {
        // Telemetry errors never block ads
      }

      let result: AdResult;
      if (this.mode === 'sandbox') {
        try {
          result = await this.presentSandboxAd(placement);
        } catch {
          result = { completed: false, placement, rewardGranted: false };
        }
      } else {
        result = await this.requestLiveAd(placement);
      }

      if (epoch !== this.runEpoch) {
        return { completed: false, placement, rewardGranted: false };
      }

      if (result.completed && result.rewardGranted) {
        if (placement === 'rewarded_revive') {
          this.rewardedReviveUsedInRun = true;
        } else if (placement === 'rewarded_double_daily') {
          this.doubleDailyUsedInRun = true;
        }
      }

      if (result.completed) {
        try {
          this.onComplete?.(result, this.mode);
        } catch {
          // Ignore telemetry errors
        }
      }

      return result;
    } finally {
      this.inFlightKeys.delete(flightKey);
    }
  }

  private async requestLiveAd(placement: AdPlacement): Promise<AdResult> {
    const isRewarded = placement !== 'interstitial_post_run';
    try {
      if (this.provider === 'adsense_h5') {
        return await this.invokeAdSenseH5(placement, isRewarded);
      }
      if (this.provider === 'applixir') {
        return await this.invokeAppLixir(placement);
      }
      if (this.provider === 'playgama') {
        return await this.invokePlaygama(placement, isRewarded);
      }
      if (this.provider === 'adsgram') {
        return await this.invokeAdsgram(placement);
      }
      return { completed: false, placement, rewardGranted: false };
    } catch {
      return { completed: false, placement, rewardGranted: false };
    }
  }

  private invokeAdSenseH5(
    placement: AdPlacement,
    isRewarded: boolean
  ): Promise<AdResult> {
    const win =
      typeof window !== 'undefined'
        ? (window as unknown as {
            adBreak?: (opts: Record<string, unknown>) => void;
          })
        : null;

    if (!win || typeof win.adBreak !== 'function') {
      return Promise.resolve({
        completed: !isRewarded,
        placement,
        rewardGranted: false,
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (completed: boolean, rewardGranted: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ completed, placement, rewardGranted });
      };

      const timer = setTimeout(() => {
        finish(false, false);
      }, this.liveTimeoutMs);

      try {
        win.adBreak!({
          type: isRewarded ? 'reward' : 'next',
          name: placement,
          beforeReward: (showAdFn: () => void) => {
            try {
              showAdFn();
            } catch {
              finish(false, false);
            }
          },
          adViewed: () => {
            finish(true, isRewarded);
          },
          adDismissed: () => {
            finish(false, false);
          },
          adBreakDone: (placementInfo?: { breakStatus?: string }) => {
            if (!isRewarded) {
              finish(true, false);
            } else if (placementInfo?.breakStatus !== 'viewed') {
              finish(false, false);
            }
          },
        });
      } catch {
        finish(false, false);
      }
    });
  }

  private invokeAppLixir(placement: AdPlacement): Promise<AdResult> {
    const win =
      typeof window !== 'undefined'
        ? (window as unknown as {
            invokeApplixirVideoUnit?: (opts: Record<string, unknown>) => void;
          })
        : null;

    if (!win || typeof win.invokeApplixirVideoUnit !== 'function') {
      return Promise.resolve({
        completed: false,
        placement,
        rewardGranted: false,
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (completed: boolean, rewardGranted: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ completed, placement, rewardGranted });
      };
      const timer = setTimeout(() => finish(false, false), this.liveTimeoutMs);
      try {
        const zoneId = Number(this.env.VITE_APPLIXIR_ZONE_ID ?? 0) || undefined;
        win.invokeApplixirVideoUnit!({
          zoneId,
          adStatusCb: (status: string) => {
            if (status === 'ad-watched' || status === 'fb-watched') {
              finish(true, placement !== 'interstitial_post_run');
            } else if (
              status === 'ad-blocker' ||
              status === 'network-error' ||
              status === 'sys-closing'
            ) {
              finish(false, false);
            }
          },
        });
      } catch {
        finish(false, false);
      }
    });
  }

  private invokePlaygama(
    placement: AdPlacement,
    isRewarded: boolean
  ): Promise<AdResult> {
    const win =
      typeof window !== 'undefined'
        ? (window as unknown as {
            bridge?: {
              advertisement?: {
                showRewarded?: () => Promise<void>;
                showInterstitial?: () => Promise<void>;
              };
            };
          })
        : null;
    const adv = win?.bridge?.advertisement;
    if (!adv) {
      return Promise.resolve({
        completed: !isRewarded,
        placement,
        rewardGranted: false,
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (completed: boolean, rewardGranted: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ completed, placement, rewardGranted });
      };
      const timer = setTimeout(() => finish(false, false), this.liveTimeoutMs);
      try {
        const op = isRewarded ? adv.showRewarded?.() : adv.showInterstitial?.();
        if (!op) {
          finish(false, false);
          return;
        }
        op.then(
          () => finish(true, isRewarded),
          () => finish(false, false)
        );
      } catch {
        finish(false, false);
      }
    });
  }

  private invokeAdsgram(placement: AdPlacement): Promise<AdResult> {
    const win =
      typeof window !== 'undefined'
        ? (window as unknown as {
            Adsgram?: {
              init?: (opts: { blockId: string }) => {
                show?: () => Promise<{ done?: boolean }>;
              };
            };
          })
        : null;
    const blockId = this.env.VITE_ADSGRAM_BLOCK_ID?.trim() ?? '';
    const adsgramInit = win?.Adsgram?.init;
    if (!adsgramInit || !blockId) {
      return Promise.resolve({
        completed: false,
        placement,
        rewardGranted: false,
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (completed: boolean, rewardGranted: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ completed, placement, rewardGranted });
      };
      const timer = setTimeout(() => finish(false, false), this.liveTimeoutMs);
      try {
        const controller = adsgramInit({ blockId });
        const op = controller?.show?.();
        if (!op) {
          finish(false, false);
          return;
        }
        op.then(
          (res) => {
            const ok = Boolean(res?.done);
            finish(ok, ok && placement !== 'interstitial_post_run');
          },
          () => finish(false, false)
        );
      } catch {
        finish(false, false);
      }
    });
  }
}
