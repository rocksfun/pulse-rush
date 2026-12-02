export interface TelegramWebAppGlobal {
  initData?: string;
  initDataUnsafe?: {
    user?: {
      id?: number;
      username?: string;
      first_name?: string;
    };
    start_param?: string;
  };
  ready?: () => void;
  expand?: () => void;
  openInvoice?: (
    url: string,
    callback?: (status: 'paid' | 'cancelled' | 'failed' | 'pending') => void
  ) => void;
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy') => void;
  };
}

export interface AdsgramController {
  show?: () => Promise<{ done?: boolean; description?: string; state?: string }>;
}

export interface AdsgramGlobal {
  init?: (opts: { blockId: string }) => AdsgramController;
}

function getWindow(): {
  Telegram?: { WebApp?: TelegramWebAppGlobal };
  Adsgram?: AdsgramGlobal;
} | null {
  try {
    return typeof window !== 'undefined'
      ? (window as unknown as {
          Telegram?: { WebApp?: TelegramWebAppGlobal };
          Adsgram?: AdsgramGlobal;
        })
      : null;
  } catch {
    return null;
  }
}

export function isTelegramMiniApp(): boolean {
  const tg = getWindow()?.Telegram?.WebApp;
  return Boolean(tg);
}

export function initTelegramMiniApp(): {
  active: boolean;
  startParam?: string;
} {
  const tg = getWindow()?.Telegram?.WebApp;
  if (!tg) {
    return { active: false };
  }
  try {
    tg.ready?.();
    tg.expand?.();
  } catch {
    // Ignore restricted WebView errors
  }
  return {
    active: true,
    startParam: tg.initDataUnsafe?.start_param,
  };
}

export function openTelegramStarsInvoice(
  invoiceUrl: string
): Promise<'paid' | 'cancelled' | 'failed' | 'pending' | 'unavailable'> {
  const tg = getWindow()?.Telegram?.WebApp;
  if (!tg || typeof tg.openInvoice !== 'function' || !invoiceUrl) {
    return Promise.resolve('unavailable');
  }
  return new Promise((resolve) => {
    try {
      tg.openInvoice!(invoiceUrl, (status) => {
        resolve(status ?? 'failed');
      });
    } catch {
      resolve('failed');
    }
  });
}

export async function showAdsgramRewardedAd(blockId: string): Promise<boolean> {
  const trimmed = blockId.trim();
  const adsgram = getWindow()?.Adsgram;
  if (!trimmed || !adsgram || typeof adsgram.init !== 'function') {
    return false;
  }
  try {
    const controller = adsgram.init({ blockId: trimmed });
    const res = await controller?.show?.();
    return Boolean(res?.done);
  } catch {
    return false;
  }
}
