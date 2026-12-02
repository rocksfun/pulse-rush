import { afterEach, describe, expect, it, vi } from 'vitest';
import capacitorConfig from '../../capacitor.config.ts';
import {
  detectPlatform,
  getCapacitorPlatform,
  initTelegramMiniApp,
  isCapacitorNative,
  isTelegramMiniApp,
  openTelegramStarsInvoice,
  registerCapacitorPush,
  showAdsgramRewardedAd,
  triggerCapacitorHaptic,
} from '../../src/platform/index.ts';

describe('platform bridges & capacitor config', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defines valid structural Capacitor configuration', () => {
    expect(capacitorConfig.appId).toBe('com.pulserush.game');
    expect(capacitorConfig.appName).toBe('PULSE RUSH');
    expect(capacitorConfig.webDir).toBe('dist');
    expect(capacitorConfig.server?.androidScheme).toBe('https');
  });

  it('defaults safely to web with zero globals', async () => {
    expect(detectPlatform()).toBe('web');
    expect(isTelegramMiniApp()).toBe(false);
    expect(isCapacitorNative()).toBe(false);
    expect(getCapacitorPlatform()).toBe('web');
    expect(initTelegramMiniApp()).toEqual({ active: false });
    expect(await openTelegramStarsInvoice('https://t.me/$x')).toBe('unavailable');
    expect(await showAdsgramRewardedAd('block-1')).toBe(false);
    expect(await triggerCapacitorHaptic('LIGHT')).toBe(false);
    expect(await registerCapacitorPush()).toBe(false);
  });

  it('detects Telegram Mini App & Adsgram globals safely', async () => {
    const ready = vi.fn();
    const expand = vi.fn();
    vi.stubGlobal('window', {
      Telegram: {
        WebApp: {
          initDataUnsafe: { start_param: 'duel-123' },
          ready,
          expand,
          openInvoice: (_url: string, cb?: (s: 'paid') => void) => cb?.('paid'),
        },
      },
      Adsgram: {
        init: () => ({
          show: async () => ({ done: true }),
        }),
      },
    });

    expect(detectPlatform()).toBe('telegram');
    expect(initTelegramMiniApp()).toEqual({
      active: true,
      startParam: 'duel-123',
    });
    expect(ready).toHaveBeenCalledTimes(1);
    expect(expand).toHaveBeenCalledTimes(1);
    expect(await openTelegramStarsInvoice('https://t.me/$inv')).toBe('paid');
    expect(await showAdsgramRewardedAd('block-1')).toBe(true);
  });

  it('detects Capacitor native platform & plugins safely', async () => {
    const impact = vi.fn(async () => {});
    const register = vi.fn(async () => {});
    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
        Plugins: {
          Haptics: { impact },
          PushNotifications: {
            requestPermissions: async () => ({ receive: 'granted' }),
            register,
          },
        },
      },
    });

    expect(detectPlatform()).toBe('ios');
    expect(await triggerCapacitorHaptic('MEDIUM')).toBe(true);
    expect(impact).toHaveBeenCalledWith({ style: 'MEDIUM' });
    expect(await registerCapacitorPush()).toBe(true);
    expect(register).toHaveBeenCalledTimes(1);
  });
});
