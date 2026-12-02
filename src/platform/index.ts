import { getCapacitorPlatform, isCapacitorNative } from './capacitorBridge.ts';
import { isTelegramMiniApp } from './telegramBridge.ts';

export * from './telegramBridge.ts';
export * from './capacitorBridge.ts';

export type RuntimePlatform = 'telegram' | 'ios' | 'android' | 'web';

export function detectPlatform(): RuntimePlatform {
  if (isTelegramMiniApp()) {
    return 'telegram';
  }
  if (isCapacitorNative()) {
    const p = getCapacitorPlatform();
    if (p === 'ios') return 'ios';
    if (p === 'android') return 'android';
  }
  return 'web';
}
