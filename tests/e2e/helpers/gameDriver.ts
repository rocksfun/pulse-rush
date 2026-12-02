import { expect, type Locator, type Page } from '@playwright/test';
import { byTestId, skuLocator, TEST_IDS, type CanonicalSkuId } from './selectors';

export type RunStopState = 'REVIVE_OFFER' | 'GAME_OVER';

export function parseNumericText(text: string | null | undefined): number {
  if (!text) return 0;
  const match = text.match(/-?\d[\d,]*/);
  if (!match) return 0;
  const normalized = match[0].replace(/,/g, '');
  const parsed = Number.parseInt(normalized, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function tapControl(locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeVisible();
  await locator.tap();
}

export async function tapCanvasRelative(
  page: Page,
  relX = 0.5,
  relY = 0.72
): Promise<void> {
  const canvas = byTestId(page, TEST_IDS.gameCanvas);
  const box = await canvas.boundingBox();
  if (!box || box.width < 100 || box.height < 100) {
    throw new Error(`Invalid game-canvas boundingBox: ${JSON.stringify(box)}`);
  }
  await page.touchscreen.tap(box.x + box.width * relX, box.y + box.height * relY);
}

export async function assertCanvasLiveness(page: Page, intervalMs = 250): Promise<void> {
  const canvas = byTestId(page, TEST_IDS.gameCanvas);
  await expect(canvas).toBeVisible();
  const frame1 = await canvas.screenshot();
  await page.waitForTimeout(intervalMs);
  const frame2 = await canvas.screenshot();
  expect(Buffer.compare(frame1, frame2)).not.toBe(0);
}

export async function startRunFromMenu(
  page: Page,
  mode: 'classic' | 'daily' = 'classic'
): Promise<void> {
  if (mode === 'daily') {
    await tapControl(byTestId(page, TEST_IDS.btnDaily));
    // Some UI flows enter Daily mode and immediately start; others select Daily and keep btn-play visible.
    await page.waitForTimeout(200);
    const playBtn = byTestId(page, TEST_IDS.btnPlay);
    if (await playBtn.isVisible().catch(() => false)) {
      await tapControl(playBtn);
    }
  } else {
    await tapControl(byTestId(page, TEST_IDS.btnPlay));
  }
  await expect(byTestId(page, TEST_IDS.btnPlay)).toBeHidden({ timeout: 5_000 });
}

/**
 * Two-phase bounded opaque-box runner that drives an active run until MISS opens
 * either REVIVE_OFFER or GAME_OVER (without assuming exact gate coordinates).
 */
export async function playUntilRunStops(
  page: Page,
  opts: { idleMs?: number; maxWaitMs?: number } = {}
): Promise<RunStopState> {
  const idleMs = opts.idleMs ?? 8_000;
  const maxWaitMs = opts.maxWaitMs ?? 24_000;
  const start = Date.now();
  let lateralToggle = false;

  while (Date.now() - start < maxWaitMs) {
    if (await byTestId(page, TEST_IDS.reviveModal).isVisible().catch(() => false)) {
      return 'REVIVE_OFFER';
    }
    if (await byTestId(page, TEST_IDS.gameoverModal).isVisible().catch(() => false)) {
      return 'GAME_OVER';
    }
    // If an interstitial ad overlay appears on GAME_OVER transition, detect and wait/handle outside or return GAME_OVER
    if (await byTestId(page, TEST_IDS.adOverlay).isVisible().catch(() => false)) {
      return 'GAME_OVER';
    }

    const elapsed = Date.now() - start;
    if (elapsed >= idleMs) {
      lateralToggle = !lateralToggle;
      await tapCanvasRelative(page, lateralToggle ? 0.22 : 0.78, 0.72).catch(() => {});
      await page.waitForTimeout(160);
    } else {
      await page.waitForTimeout(150);
    }
  }

  throw new Error(`Timed out after ${maxWaitMs}ms waiting for REVIVE_OFFER or GAME_OVER`);
}

export async function completeSandboxAd(
  page: Page,
  opts: { verifyEarlyClaimBlocked?: boolean } = {}
): Promise<void> {
  const overlay = byTestId(page, TEST_IDS.adOverlay);
  const countdown = byTestId(page, TEST_IDS.adCountdown);
  const claimBtn = byTestId(page, TEST_IDS.btnAdClaim);

  await expect(overlay).toBeVisible({ timeout: 5_000 });
  await expect(countdown).toBeVisible();

  if (opts.verifyEarlyClaimBlocked) {
    const isDisabled = await claimBtn.isDisabled().catch(() => false);
    if (isDisabled) {
      await expect(claimBtn).toBeDisabled();
    } else {
      await claimBtn.click({ force: true }).catch(() => {});
      await expect(overlay).toBeVisible();
    }
  }

  await expect(claimBtn).toBeEnabled({ timeout: 6_500 });
  await tapControl(claimBtn);
  await expect(overlay).toBeHidden({ timeout: 5_000 });
}

export async function finishRunToGameOver(
  page: Page,
  opts: { dismissInterstitial?: boolean } = {}
): Promise<void> {
  const stopState = await playUntilRunStops(page);
  if (stopState === 'REVIVE_OFFER') {
    await tapControl(byTestId(page, TEST_IDS.btnReviveSkip));
  }

  if (opts.dismissInterstitial) {
    // Allow brief transition tick for interstitial overlay to mount if triggered.
    await page.waitForTimeout(200);
    if (await byTestId(page, TEST_IDS.adOverlay).isVisible().catch(() => false)) {
      await completeSandboxAd(page);
    }
  }

  await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible({ timeout: 10_000 });
}

export async function retryFromGameOver(page: Page): Promise<void> {
  const gameoverModal = byTestId(page, TEST_IDS.gameoverModal);
  await tapControl(byTestId(page, TEST_IDS.btnRetry));
  await expect(gameoverModal).toBeHidden({ timeout: 3_000 });
}

/**
 * Adaptive multi-attempt scoring driver: exercises real mobile taps across varied
 * cadences until hud-score > 0 (tolerates physics speed/phase tuning).
 */
export async function playForPositiveScore(
  page: Page,
  maxAttempts = 3,
  opts: { ensurePlaying?: boolean } = {}
): Promise<{ score: number; comboText: string }> {
  const cadences = [340, 480, 240];

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const cadence = cadences[attempt % cadences.length];
    const attemptStart = Date.now();
    let toggle = false;

    while (Date.now() - attemptStart < 12_000) {
      const scoreText = await byTestId(page, TEST_IDS.hudScore).textContent().catch(() => '0');
      const score = parseNumericText(scoreText);
      const isStopped =
        (await byTestId(page, TEST_IDS.reviveModal).isVisible().catch(() => false)) ||
        (await byTestId(page, TEST_IDS.gameoverModal).isVisible().catch(() => false)) ||
        (await byTestId(page, TEST_IDS.adOverlay).isVisible().catch(() => false));

      if (score > 0 && (!opts.ensurePlaying || !isStopped)) {
        const comboText = (await byTestId(page, TEST_IDS.hudCombo).textContent().catch(() => '')) || '';
        return { score, comboText };
      }

      if (await byTestId(page, TEST_IDS.reviveModal).isVisible().catch(() => false)) {
        await tapControl(byTestId(page, TEST_IDS.btnReviveSkip));
      }
      if (await byTestId(page, TEST_IDS.adOverlay).isVisible().catch(() => false)) {
        await completeSandboxAd(page);
      }
      if (await byTestId(page, TEST_IDS.gameoverModal).isVisible().catch(() => false)) {
        const finalScore = parseNumericText(
          await byTestId(page, TEST_IDS.finalScore).textContent().catch(() => '0')
        );
        if (finalScore > 0 && !opts.ensurePlaying) {
          return { score: finalScore, comboText: '' };
        }
        if (attempt < maxAttempts - 1) {
          await retryFromGameOver(page);
          break;
        }
        if (opts.ensurePlaying) {
          await retryFromGameOver(page);
          return { score: 0, comboText: '' };
        }
        return { score: finalScore, comboText: '' };
      }

      toggle = !toggle;
      await tapCanvasRelative(page, toggle ? 0.42 : 0.58, 0.72).catch(() => {});
      await page.waitForTimeout(cadence);
    }
  }

  if (opts.ensurePlaying && (await byTestId(page, TEST_IDS.gameoverModal).isVisible().catch(() => false))) {
    await retryFromGameOver(page);
  }
  const fallbackScore = parseNumericText(
    await byTestId(page, TEST_IDS.hudScore).textContent().catch(() => '0')
  );
  const comboText = (await byTestId(page, TEST_IDS.hudCombo).textContent().catch(() => '')) || '';
  return { score: fallbackScore, comboText };
}

/**
 * Measures GAME_OVER -> PLAYING transition latency on btn-retry.
 * Verifies sub-0.2s in-browser state reset plus bounded wall-clock transition.
 */
export async function measureInstantRetryMs(page: Page): Promise<{
  wallMs: number;
  domTransitionMs: number;
}> {
  const gameoverModal = byTestId(page, TEST_IDS.gameoverModal);
  const retryBtn = byTestId(page, TEST_IDS.btnRetry);
  await expect(gameoverModal).toBeVisible();
  await expect(retryBtn).toBeVisible();

  await page.evaluate(() => {
    const win = window as unknown as { __retryObserverMs?: number; __retryClickPerf?: number };
    win.__retryObserverMs = -1;
    win.__retryClickPerf = 0;

    const modal = document.querySelector('[data-testid="gameover-modal"]');
    const btn = document.querySelector('[data-testid="btn-retry"]');
    if (!modal || !btn) {
      throw new Error('measureInstantRetryMs: gameover-modal or btn-retry not found in DOM');
    }

    const isModalHidden = (el: Element): boolean => {
      if (!el.isConnected) return true;
      if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
      const style = window.getComputedStyle(el);
      return (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.opacity === '0'
      );
    };

    const obs = new MutationObserver(() => {
      if (isModalHidden(modal)) {
        if (win.__retryClickPerf && win.__retryClickPerf > 0 && win.__retryObserverMs === -1) {
          win.__retryObserverMs = performance.now() - win.__retryClickPerf;
        }
        obs.disconnect();
      }
    });
    obs.observe(document.body, { childList: true, subtree: true, attributes: true });

    btn.addEventListener(
      'pointerdown',
      () => {
        if (win.__retryObserverMs === -1) {
          win.__retryClickPerf = performance.now();
        }
      },
      { once: true, capture: true }
    );
    btn.addEventListener(
      'click',
      () => {
        if (win.__retryObserverMs === -1) {
          win.__retryClickPerf = performance.now();
        }
      },
      { once: true, capture: true }
    );
  });

  const wallStart = Date.now();
  await tapControl(retryBtn);
  await expect(gameoverModal).toBeHidden({ timeout: 2_000 });
  const wallMs = Date.now() - wallStart;

  const domTransitionMs = await page.evaluate(() => {
    const win = window as unknown as { __retryObserverMs?: number };
    return typeof win.__retryObserverMs === 'number' ? win.__retryObserverMs : -1;
  });

  if (domTransitionMs < 0) {
    throw new Error(
      `measureInstantRetryMs: gameover-modal hid (wallMs=${wallMs}) without triggering MutationObserver`
    );
  }

  return { wallMs, domTransitionMs };
}

export async function openShop(page: Page): Promise<void> {
  await tapControl(byTestId(page, TEST_IDS.btnShop));
  await expect(byTestId(page, TEST_IDS.shopModal)).toBeVisible({ timeout: 5_000 });
}

export async function performSandboxCheckout(
  page: Page,
  skuId: CanonicalSkuId,
  action: 'confirm' | 'cancel' = 'confirm',
  opts: { closeShopAfter?: boolean } = {}
): Promise<string> {
  const shopModal = byTestId(page, TEST_IDS.shopModal);
  if (!(await shopModal.isVisible().catch(() => false))) {
    await openShop(page);
  }

  await tapControl(skuLocator(page, skuId));
  const checkoutModal = byTestId(page, TEST_IDS.checkoutModal);
  await expect(checkoutModal).toBeVisible({ timeout: 5_000 });

  if (action === 'confirm') {
    await tapControl(byTestId(page, TEST_IDS.btnCheckoutConfirm));
  } else {
    await tapControl(byTestId(page, TEST_IDS.btnCheckoutCancel));
  }

  const statusText = (await byTestId(page, TEST_IDS.checkoutStatus).textContent().catch(() => '')) || '';

  // Wait briefly in case checkout modal auto-closes or shows final status
  await page.waitForTimeout(250);
  if (opts.closeShopAfter && (await shopModal.isVisible().catch(() => false))) {
    await tapControl(byTestId(page, TEST_IDS.btnCloseShop));
    await expect(shopModal).toBeHidden({ timeout: 5_000 });
  }

  return statusText;
}
