import './styles.css';
import { initTelegramMiniApp, registerCapacitorPush } from './platform/index.ts';
import { TelemetryClient } from './telemetry/index.ts';
import { createGameApp } from './ui/index.ts';

export function registerServiceWorker(): void {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return;
  }
  const register = (): void => {
    try {
      const swUrl = `${import.meta.env.BASE_URL}sw.js`;
      void navigator.serviceWorker.register(swUrl).catch(() => {});
    } catch {
      // Safe no-op in restricted browser contexts
    }
  };
  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}

function bootstrap(): void {
  const mount = document.getElementById('app');
  if (!mount) return;
  initTelegramMiniApp();
  void registerCapacitorPush();
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? '';
  const telemetry = new TelemetryClient({ apiBaseUrl });
  createGameApp({ root: mount, apiBaseUrl, telemetry });
  registerServiceWorker();
}

bootstrap();
