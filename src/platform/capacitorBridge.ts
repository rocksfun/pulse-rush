export interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => 'ios' | 'android' | 'web' | string;
  Plugins?: {
    Haptics?: {
      impact?: (opts: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }) => Promise<void>;
    };
    PushNotifications?: {
      requestPermissions?: () => Promise<{ receive: string }>;
      register?: () => Promise<void>;
    };
    SignInWithApple?: {
      authorize?: (opts?: Record<string, unknown>) => Promise<unknown>;
    };
    AdMob?: {
      showRewardVideoAd?: () => Promise<unknown>;
      showInterstitial?: () => Promise<unknown>;
    };
  };
}

function getCapacitor(): CapacitorGlobal | null {
  try {
    if (typeof window === 'undefined') return null;
    const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
    return cap ?? null;
  } catch {
    return null;
  }
}

export function isCapacitorNative(): boolean {
  try {
    const cap = getCapacitor();
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function getCapacitorPlatform(): string {
  try {
    const cap = getCapacitor();
    return cap?.getPlatform?.() ?? 'web';
  } catch {
    return 'web';
  }
}

export async function triggerCapacitorHaptic(
  style: 'LIGHT' | 'MEDIUM' | 'HEAVY' = 'LIGHT'
): Promise<boolean> {
  const haptics = getCapacitor()?.Plugins?.Haptics;
  if (!isCapacitorNative() || typeof haptics?.impact !== 'function') {
    return false;
  }
  try {
    await haptics.impact({ style });
    return true;
  } catch {
    return false;
  }
}

export async function registerCapacitorPush(): Promise<boolean> {
  const push = getCapacitor()?.Plugins?.PushNotifications;
  if (!isCapacitorNative() || !push) {
    return false;
  }
  try {
    const perm = await push.requestPermissions?.();
    if (perm?.receive === 'granted') {
      await push.register?.();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function signInWithAppleNative(): Promise<unknown | null> {
  const apple = getCapacitor()?.Plugins?.SignInWithApple;
  if (!isCapacitorNative() || typeof apple?.authorize !== 'function') {
    return null;
  }
  try {
    return await apple.authorize();
  } catch {
    return null;
  }
}
