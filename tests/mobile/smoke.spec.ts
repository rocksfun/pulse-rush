import { expect, test } from '@playwright/test';
import { SELECTORS } from '../../src/contracts/index.ts';
import { encodeDuelPayload } from '../../src/prng/index.ts';

test.describe('PULSE RUSH Mobile Smoke Suite', () => {
  test('renders mobile menu cleanly with zero console/page errors and zero horizontal overflow', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    await page.goto('/');

    await expect(page.locator(SELECTORS.gameRoot)).toBeVisible();
    await expect(page.locator(SELECTORS.gameCanvas)).toBeVisible();
    await expect(page.locator(SELECTORS.btnPlay)).toBeVisible();
    await expect(page.locator(SELECTORS.btnDaily)).toBeVisible();
    await expect(page.locator(SELECTORS.btnShop)).toBeVisible();
    await expect(page.locator(SELECTORS.btnRivals)).toBeVisible();

    const layoutMetrics = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="game-root"]') as HTMLElement;
      const canvas = document.querySelector('[data-testid="game-canvas"]') as HTMLElement;
      const rootStyle = window.getComputedStyle(root);
      const canvasStyle = window.getComputedStyle(canvas);
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        rootTouchAction: rootStyle.touchAction,
        canvasTouchAction: canvasStyle.touchAction,
      };
    });

    expect(layoutMetrics.scrollWidth).toBeLessThanOrEqual(layoutMetrics.innerWidth);
    expect(layoutMetrics.rootTouchAction).toBe('none');
    expect(layoutMetrics.canvasTouchAction).toBe('none');
    expect(errors).toEqual([]);
  });

  test('maintains zero horizontal overflow on 320x568 and 430x932 viewports', async ({ page }) => {
    for (const vp of [
      { width: 320, height: 568 },
      { width: 430, height: 932 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/');
      await expect(page.locator(SELECTORS.btnPlay)).toBeVisible();
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    }
  });

  test('executes touch Snap-Dash gameplay, revive skip, gameover summary, and <200ms instant retry', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await page.locator(SELECTORS.btnPlay).tap();
    await expect(page.locator(SELECTORS.btnPlay)).toBeHidden();

    // Tap canvas to Snap-Dash onto Gate 0's rail for PERFECT
    await page.locator(SELECTORS.gameCanvas).tap();

    // Wait for Gate 0 clearance (~1.48s)
    await expect(page.locator(SELECTORS.hudScore)).not.toHaveText('0', { timeout: 4000 });
    const scoreAfterGate0 = Number(await page.locator(SELECTORS.hudScore).textContent());
    expect(scoreAfterGate0).toBeGreaterThanOrEqual(100);

    // Wait for idle collision -> REVIVE_OFFER
    await expect(page.locator(SELECTORS.reviveModal)).toBeVisible({ timeout: 10000 });
    await page.locator(SELECTORS.btnReviveSkip).tap();

    // GAME_OVER modal
    await expect(page.locator(SELECTORS.gameoverModal)).toBeVisible();
    await expect(page.locator(SELECTORS.finalScore)).not.toHaveText('');
    await expect(page.locator(SELECTORS.emojiPreview)).toContainText('⚡');

    // Measure < 200ms instant retry
    const retryBtn = page.locator(SELECTORS.btnRetry);
    const startMs = Date.now();
    await retryBtn.tap();
    await expect(page.locator(SELECTORS.gameoverModal)).toBeHidden();
    const elapsedMs = Date.now() - startMs;
    expect(elapsedMs).toBeLessThan(200);
    await expect(page.locator(SELECTORS.hudScore)).toHaveText('0');

    expect(errors).toEqual([]);
  });

  test('supports 1x Rewarded Ad revive and goes straight to GAME_OVER on second MISS', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await page.locator(SELECTORS.btnPlay).tap();

    // Wait for Gate 0 idle collision (~1.73s) -> REVIVE_OFFER
    await expect(page.locator(SELECTORS.reviveModal)).toBeVisible({ timeout: 5000 });
    await page.locator(SELECTORS.btnReviveAd).tap();

    await expect(page.locator(SELECTORS.adOverlay)).toBeVisible();
    await expect(page.locator(SELECTORS.btnAdClaim)).toBeEnabled({ timeout: 6000 });
    await page.locator(SELECTORS.btnAdClaim).tap();

    await expect(page.locator(SELECTORS.adOverlay)).toBeHidden();
    await expect(page.locator(SELECTORS.reviveModal)).toBeHidden();

    // Wait for next collision -> straight to GAME_OVER (no 2nd revive offer)
    await expect(page.locator(SELECTORS.gameoverModal)).toBeVisible({ timeout: 10000 });
    await expect(page.locator(SELECTORS.reviveModal)).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('supports Shop & Sandbox Checkout and updates hud-tokens', async ({ page }) => {
    await page.goto('/');
    await page.locator(SELECTORS.btnShop).tap();
    await expect(page.locator(SELECTORS.shopModal)).toBeVisible();

    await page.locator(SELECTORS.skuReviveTokens15).tap();
    await expect(page.locator(SELECTORS.checkoutModal)).toBeVisible();
    await page.locator(SELECTORS.btnCheckoutConfirm).tap();

    await expect(page.locator(SELECTORS.checkoutModal)).toBeHidden();
    await expect(page.locator(SELECTORS.hudTokens)).toContainText('15');
  });

  test('handles daily, valid duel, and malformed duel URL deep-links cleanly', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    // Daily mode
    await page.goto('/?mode=daily');
    await expect(page.locator(SELECTORS.btnDaily)).toContainText('DAILY #');

    // Valid duel link
    const payload = encodeDuelPayload({
      v: 1,
      seed: 'duel-test-seed',
      rivalName: 'Nova',
      rivalScore: 1250,
      checkpoints: [115, 115, 115],
    });
    await page.goto(`/?duel=${payload}`);
    await expect(page.locator(SELECTORS.rivalBanner)).toBeVisible();
    await expect(page.locator(SELECTORS.rivalBanner)).toContainText("Beat Nova's 1250!");
    await expect(page.locator(SELECTORS.hudRivalDelta)).toBeVisible();

    // Malformed duel link must fall back without pageerror
    await page.goto('/?duel=invalid_base64_payload!!!');
    await expect(page.locator(SELECTORS.btnPlay)).toBeVisible();
    await expect(page.locator(SELECTORS.rivalBanner)).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('serves PWA manifest, service worker, icons, and compliance pages with HTTP 200', async ({
    page,
    request,
  }) => {
    const paths = [
      '/manifest.json',
      '/sw.js',
      '/icons/icon.svg',
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/privacy.html',
      '/support.html',
    ];

    for (const p of paths) {
      const res = await request.get(p);
      expect(res.status(), `Expected 200 for ${p}`).toBe(200);
    }

    const manifest = await (await request.get('/manifest.json')).json();
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');

    // Verify privacy & support pages render cleanly without horizontal overflow
    for (const docPath of ['/privacy.html', '/support.html']) {
      await page.goto(docPath);
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
      await expect(page.locator('a[href="./"]').first()).toBeVisible();
    }
  });
});
