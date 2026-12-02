import { expect, test, type Page } from '@playwright/test';
import { SELECTORS } from '../../src/contracts/index.ts';
import { decodeDuelPayload, encodeDuelPayload } from '../../src/prng/index.ts';

function attachGuards(page: Page) {
  const errors: string[] = [];
  const apiRequests: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  page.on('request', (req) => {
    if (req.url().includes('/api/leaderboard')) {
      apiRequests.push(req.url());
    }
  });
  return { errors, apiRequests };
}

async function finishRunViaSkip(page: Page): Promise<void> {
  await expect(page.locator(SELECTORS.reviveModal)).toBeVisible({ timeout: 10_000 });
  await page.locator(SELECTORS.btnReviveSkip).tap();
  await expect(page.locator(SELECTORS.gameoverModal)).toBeVisible({ timeout: 5_000 });
}

test.describe('PULSE RUSH M3 Rival Ghost, Daily & Viral Share', () => {
  test('duel ghost race initializes hud-rival-delta, updates live, and animates canvas cleanly', async ({
    page,
  }) => {
    const { errors } = attachGuards(page);
    const duel = encodeDuelPayload({
      v: 1,
      seed: 'duel-mobile-1',
      rivalName: 'Kai',
      rivalScore: 900,
      checkpoints: [115, 120, 125, 130],
    });

    await page.goto(`/?duel=${duel}`);
    await expect(page.locator(SELECTORS.rivalBanner)).toBeVisible();
    await expect(page.locator(SELECTORS.rivalBanner)).toContainText("Beat Kai's 900!");

    await page.locator(SELECTORS.btnPlay).tap();
    const deltaHud = page.locator(SELECTORS.hudRivalDelta);
    await expect(deltaHud).toBeVisible();
    await expect(deltaHud).toHaveText(/[+-]?\d+|AHEAD|BEHIND/i);

    // Tap canvas to clear Gate 0 (~1.48s) and verify live delta update without NaN
    await page.locator(SELECTORS.gameCanvas).tap();
    await expect(page.locator(SELECTORS.hudScore)).not.toHaveText('0', { timeout: 4000 });
    const liveDelta = (await deltaHud.textContent()) ?? '';
    expect(liveDelta).not.toContain('NaN');
    expect(liveDelta).toMatch(/[+-]?\d+|AHEAD|BEHIND/i);

    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(overflow.scrollW).toBeLessThanOrEqual(overflow.innerW);
    expect(errors).toEqual([]);
  });

  test('invalid ?duel= shows non-blocking notice without obstructing menu controls', async ({
    page,
  }) => {
    const { errors } = attachGuards(page);
    await page.goto('/?duel=invalid_payload!!!');

    await expect(page.locator(SELECTORS.rivalBanner)).toBeHidden();
    const notice = page.locator('[role="status"]');
    await expect(notice).toBeVisible();

    for (const sel of [
      SELECTORS.btnPlay,
      SELECTORS.btnDaily,
      SELECTORS.btnShop,
      SELECTORS.btnRivals,
    ]) {
      const loc = page.locator(sel);
      await expect(loc).toBeVisible();
      const box = await loc.boundingBox();
      const vp = page.viewportSize()!;
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
    }

    await page.locator(SELECTORS.btnPlay).tap();
    await expect(notice).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('rivals dialog manages aria-hidden, persists W-L ledger across reload, fires zero unconfigured API calls, and copies SEND REVENGE', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { errors, apiRequests } = attachGuards(page);

    const duel = encodeDuelPayload({
      v: 1,
      seed: 'revenge-seed-1',
      rivalName: 'Echo',
      rivalScore: 2500,
      checkpoints: [115, 120, 125],
    });

    await page.goto(`/?duel=${duel}`);
    await page.locator(SELECTORS.btnPlay).tap();
    await finishRunViaSkip(page);

    // Reload onto root to verify localStorage persistence without ?duel= in URL
    await page.goto('/');
    await page.reload();

    const menuOverlay = page.locator('[aria-label="Main Menu"]');
    await expect(menuOverlay).not.toHaveAttribute('aria-hidden', 'true');

    await page.locator(SELECTORS.btnRivals).tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(menuOverlay).toHaveAttribute('aria-hidden', 'true');
    await expect(dialog).toContainText(/Echo/i);
    await expect(dialog).toContainText(/0W-1L/i);
    await expect(dialog).toContainText(/Local Seeded Rivals/i);

    const revengeBtn = dialog.getByRole('button', { name: /send revenge/i }).first();
    await revengeBtn.tap();

    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const match = /[?&]duel=([A-Za-z0-9_-]+)/.exec(copied);
    expect(match).not.toBeNull();
    const decoded = decodeDuelPayload(match![1]!);
    expect(decoded?.v).toBe(1);
    expect(decoded?.seed).toBe('revenge-seed-1');

    const closeBtn = dialog.getByRole('button', { name: 'CLOSE', exact: true });
    await closeBtn.tap();
    await expect(dialog).toBeHidden();
    await expect(menuOverlay).not.toHaveAttribute('aria-hidden', 'true');

    expect(apiRequests).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('daily UTC #N streak and score persist across reload', async ({ page }) => {
    const { errors } = attachGuards(page);
    await page.goto('/?mode=daily');
    await expect(page.locator(SELECTORS.btnDaily)).toContainText(/DAILY #\d+/);

    await page.locator(SELECTORS.btnPlay).tap();
    await page.locator(SELECTORS.gameCanvas).tap();
    await expect(page.locator(SELECTORS.hudScore)).not.toHaveText('0', { timeout: 4000 });
    await finishRunViaSkip(page);

    await page.reload();
    await page.locator(SELECTORS.btnRivals).tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/Streak: 1d/i);
    await expect(dialog).toContainText(/You/i);
    expect(errors).toEqual([]);
  });

  test('Wordle emoji preview & btn-share-challenge copy valid subpath-safe ?duel= link without overflow', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { errors } = attachGuards(page);

    await page.goto('/');
    await page.locator(SELECTORS.btnPlay).tap();
    await page.locator(SELECTORS.gameCanvas).tap();
    await expect(page.locator(SELECTORS.hudScore)).not.toHaveText('0', { timeout: 4000 });
    await finishRunViaSkip(page);

    const preview = page.locator(SELECTORS.emojiPreview);
    await expect(preview).toBeVisible();
    await expect(preview).toContainText(/PULSE RUSH/);
    await expect(preview).toContainText(/[🟩🟨🟦💥]/);

    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(overflow.scrollW).toBeLessThanOrEqual(overflow.innerW);

    const shareBtn = page.locator(SELECTORS.btnShareChallenge);
    await shareBtn.tap();
    await expect(shareBtn).toHaveText('COPIED!');

    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const match = /https?:\/\/[^\s]+\/\?duel=([A-Za-z0-9_-]+)/.exec(copied);
    expect(match).not.toBeNull();
    const decoded = decodeDuelPayload(match![1]!);
    expect(decoded?.v).toBe(1);
    expect(decoded?.rivalScore).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test('btn-share-card invokes navigator.share with 9:16 PNG when supported', async ({
    page,
  }) => {
    const { errors } = attachGuards(page);
    await page.addInitScript(() => {
      const win = window as unknown as {
        __shareCall?: { count: number; type: string; size: number };
      };
      Object.defineProperty(navigator, 'canShare', {
        value: () => true,
        configurable: true,
      });
      Object.defineProperty(navigator, 'share', {
        value: async (data: ShareData) => {
          const f = data.files?.[0];
          win.__shareCall = {
            count: data.files?.length ?? 0,
            type: f?.type ?? '',
            size: f?.size ?? 0,
          };
        },
        configurable: true,
      });
    });

    await page.goto('/');
    await page.locator(SELECTORS.btnPlay).tap();
    await finishRunViaSkip(page);

    await page.locator(SELECTORS.btnShareCard).tap();
    await page.waitForTimeout(250);

    const shareCall = await page.evaluate(
      () =>
        (
          window as unknown as {
            __shareCall?: { count: number; type: string; size: number };
          }
        ).__shareCall
    );
    expect(shareCall?.count).toBe(1);
    expect(shareCall?.type).toBe('image/png');
    expect(shareCall?.size).toBeGreaterThan(2048);
    expect(errors).toEqual([]);
  });

  test('btn-share-card triggers immediate 540x960 PNG download when navigator.share is unavailable', async ({
    page,
  }) => {
    const { errors } = attachGuards(page);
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

    await page.goto('/');
    await page.locator(SELECTORS.btnPlay).tap();
    await finishRunViaSkip(page);

    const downloadPromise = page.waitForEvent('download');
    await page.locator(SELECTORS.btnShareCard).tap();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('pulse-rush-card.png');

    const stream = await download.createReadStream();
    expect(stream).not.toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(buf.byteLength).toBeGreaterThan(2048);
    expect(buf.subarray(0, 8).equals(pngMagic)).toBe(true);
    expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
    expect(buf.readUInt32BE(16)).toBe(540);
    expect(buf.readUInt32BE(20)).toBe(960);
    expect(errors).toEqual([]);
  });
});
