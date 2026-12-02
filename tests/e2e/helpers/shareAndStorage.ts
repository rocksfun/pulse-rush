import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { byTestId, TEST_IDS } from './selectors';

export interface ErrorGuard {
  pageErrors: Error[];
  consoleErrors: string[];
  assertClean: (opts?: { allowConsoleNetworkErrors?: boolean }) => void;
}

export function attachErrorGuard(page: Page): ErrorGuard {
  const pageErrors: Error[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err);
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  return {
    pageErrors,
    consoleErrors,
    assertClean(opts = {}) {
      expect(
        pageErrors.map((e) => e.message),
        'Expected zero uncaught pageerror exceptions'
      ).toEqual([]);

      if (!opts.allowConsoleNetworkErrors) {
        expect(
          consoleErrors,
          'Expected zero console.error messages'
        ).toEqual([]);
      } else {
        const nonNetworkErrors = consoleErrors.filter(
          (msg) => !/net::err|failed to fetch|networkerror|offline|status of 5\d\d|status of 4\d\d|500|load resource/i.test(msg)
        );
        expect(
          nonNetworkErrors,
          'Expected zero non-network console.error messages'
        ).toEqual([]);
      }
    },
  };
}

/**
 * Builds a subpath-safe relative URL preserving BASE_URL pathnames (e.g., /pulse-rush/),
 * appending monetization=sandbox so external BASE_URL tests never trigger live charges.
 */
export function withSandboxQuery(params: Record<string, string> = {}): string {
  const search = new URLSearchParams({ monetization: 'sandbox', ...params });
  return `./?${search.toString()}`;
}

export async function installClipboardSpy(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript(() => {
    const win = window as unknown as { __copiedClipboardText?: string };
    const existing = navigator.clipboard;
    const origWriteText =
      existing && typeof existing.writeText === 'function'
        ? existing.writeText.bind(existing)
        : undefined;

    const spyClipboard = {
      writeText: async (text: string): Promise<void> => {
        win.__copiedClipboardText = String(text);
        if (origWriteText) {
          try {
            await origWriteText(text);
          } catch {
            // Headless WebKit may reject native clipboard write without synchronous gesture; spy still captures text.
          }
        }
      },
      readText: async (): Promise<string> => win.__copiedClipboardText ?? '',
    };

    try {
      Object.defineProperty(navigator, 'clipboard', {
        value: spyClipboard,
        configurable: true,
      });
    } catch {
      if (existing) {
        try {
          Object.defineProperty(existing, 'writeText', {
            value: spyClipboard.writeText,
            configurable: true,
          });
        } catch {
          // Best-effort fallback if clipboard object is sealed
        }
      }
    }
  });
}

export async function grantClipboardPermissions(context: BrowserContext): Promise<void> {
  const browserName = context.browser()?.browserType().name() ?? 'chromium';
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    return;
  }
  await installClipboardSpy(context);
}

export async function readClipboardText(page: Page): Promise<string> {
  const browserName = page.context().browser()?.browserType().name() ?? 'chromium';
  const deadline = Date.now() + 1_500;
  let text = '';

  while (Date.now() < deadline) {
    if (browserName === 'chromium') {
      text = await page.evaluate(async () => navigator.clipboard.readText());
    } else {
      text = await page.evaluate(() => {
        const win = window as unknown as { __copiedClipboardText?: string };
        return win.__copiedClipboardText ?? '';
      });
    }
    if (text.length > 0) return text;
    await page.waitForTimeout(100);
  }
  return text;
}

export async function instrumentNavigatorShare(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const win = window as unknown as {
      __lastShareCall?: {
        title?: string;
        text?: string;
        url?: string;
        fileCount: number;
        fileType: string;
        fileSize: number;
      };
    };
    Object.defineProperty(navigator, 'canShare', {
      value: () => true,
      configurable: true,
    });
    Object.defineProperty(navigator, 'share', {
      value: async (data: ShareData) => {
        const firstFile = data.files && data.files.length > 0 ? data.files[0] : undefined;
        win.__lastShareCall = {
          title: data.title,
          text: data.text,
          url: data.url,
          fileCount: data.files ? data.files.length : 0,
          fileType: firstFile ? firstFile.type : '',
          fileSize: firstFile ? firstFile.size : 0,
        };
      },
      configurable: true,
    });
  });
}

export async function disableNavigatorShare(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(navigator, 'canShare', {
      value: undefined,
      configurable: true,
    });
  });
}

/**
 * Verifies PNG magic signature + IHDR chunk + 9:16 portrait dimensions.
 */
export function verifyPngBuffer9By16(buf: Buffer): { width: number; height: number } {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(buf.byteLength).toBeGreaterThan(2048);
  expect(buf.subarray(0, 8).equals(pngMagic)).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(width);

  const aspect = width / height;
  expect(Math.abs(aspect - 9 / 16)).toBeLessThan(0.05);
  return { width, height };
}

export async function snapshotLocalStorage(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key !== null) {
        out[key] = localStorage.getItem(key) ?? '';
      }
    }
    return out;
  });
}

function tryParseJsonRecursive(value: unknown, depth = 0): unknown {
  if (depth > 4) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return tryParseJsonRecursive(JSON.parse(trimmed), depth + 1);
      } catch {
        return value;
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => tryParseJsonRecursive(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = tryParseJsonRecursive(v, depth + 1);
    }
    return out;
  }
  return value;
}

export async function readParsedStorageEntries(page: Page): Promise<Record<string, unknown>> {
  const raw = await snapshotLocalStorage(page);
  const parsed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    parsed[k] = tryParseJsonRecursive(v);
  }
  return parsed;
}

function findMatchingObject(
  node: unknown,
  predicate: (obj: Record<string, unknown>) => boolean,
  seen = new Set<unknown>()
): Record<string, unknown> | null {
  if (!node || typeof node !== 'object' || seen.has(node)) return null;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findMatchingObject(item, predicate, seen);
      if (found) return found;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  if (predicate(obj)) return obj;
  for (const val of Object.values(obj)) {
    const found = findMatchingObject(val, predicate, seen);
    if (found) return found;
  }
  return null;
}

const ENTITLEMENT_KEYS = [
  'adFree',
  'rivalPro',
  'seasonPass',
  'reviveTokens',
  'unlockedSkins',
  'activeSkin',
  'signature',
] as const;

export async function getEntitlementFromStorage(page: Page): Promise<Record<string, unknown> | null> {
  const entries = await readParsedStorageEntries(page);
  return findMatchingObject(entries, (obj) =>
    ENTITLEMENT_KEYS.some((key) => Object.prototype.hasOwnProperty.call(obj, key))
  );
}

export async function hasEntitlementFlagInStorage(
  page: Page,
  flag: 'adFree' | 'rivalPro' | 'seasonPass'
): Promise<boolean> {
  const entries = await readParsedStorageEntries(page);
  return (
    findMatchingObject(entries, (obj) => obj[flag] === true) !== null
  );
}

export async function corruptAllLocalStorage(page: Page): Promise<number> {
  return page.evaluate(() => {
    const keys = Object.keys(localStorage);
    for (const k of keys) {
      localStorage.setItem(k, '{corrupt-json-e2e');
    }
    if (keys.length === 0) {
      localStorage.setItem('pulse_rush_state', '{corrupt-json-e2e');
      localStorage.setItem('pulse_rush_entitlements', '{corrupt-json-e2e');
      return 2;
    }
    return keys.length;
  });
}

/**
 * Dynamically locates entitlement-like JSON entries in localStorage and tampers
 * privilege flags while leaving/corrupting signature to verify rejection on reload.
 */
export async function tamperEntitlementSignatureInStorage(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    let tampered = false;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (
          parsed &&
          typeof parsed === 'object' &&
          ('adFree' in parsed || 'reviveTokens' in parsed || 'signature' in parsed)
        ) {
          parsed.adFree = true;
          parsed.rivalPro = true;
          parsed.seasonPass = true;
          parsed.reviveTokens = 999;
          parsed.signature = 'forged-invalid-signature-0000';
          localStorage.setItem(key, JSON.stringify(parsed));
          tampered = true;
        }
      } catch {
        // Ignore non-JSON keys
      }
    }
    return tampered;
  });
}

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const dims = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  expect(dims.scrollW).toBeLessThanOrEqual(dims.clientW);
}

export async function assertControlVisibleAndInsideViewport(
  page: Page,
  locator: Locator
): Promise<void> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  const vp = page.viewportSize();
  expect(box).not.toBeNull();
  expect(vp).not.toBeNull();
  if (box && vp) {
    expect(box.width).toBeGreaterThan(10);
    expect(box.height).toBeGreaterThan(10);
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1);
    expect(box.y).toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
  }
}

export async function assertMenuVisible(page: Page): Promise<void> {
  await expect(byTestId(page, TEST_IDS.gameRoot)).toBeVisible();
  await expect(byTestId(page, TEST_IDS.gameCanvas)).toBeVisible();
  await expect(byTestId(page, TEST_IDS.btnPlay)).toBeVisible();
  await expect(byTestId(page, TEST_IDS.btnDaily)).toBeVisible();
  await expect(byTestId(page, TEST_IDS.btnShop)).toBeVisible();
  await expect(byTestId(page, TEST_IDS.btnRivals)).toBeVisible();
}
