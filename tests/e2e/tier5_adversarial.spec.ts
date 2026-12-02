import { expect, test } from '@playwright/test';
import { buildDuelParam } from './helpers/duelPayload';
import {
  assertCanvasLiveness,
  finishRunToGameOver,
  measureInstantRetryMs,
  openShop,
  parseNumericText,
  playUntilRunStops,
  retryFromGameOver,
  startRunFromMenu,
  tapControl,
} from './helpers/gameDriver';
import { byTestId, getDoubleDailyButton, skuLocator, TEST_IDS } from './helpers/selectors';
import {
  assertMenuVisible,
  attachErrorGuard,
  hasEntitlementFlagInStorage,
  verifyPngBuffer9By16,
  withSandboxQuery,
} from './helpers/shareAndStorage';

test.describe('Tier 5 — White-Box Adversarial & Edge-Path Hardening', () => {
  test('T5-01: ?checkout=success without backend does not falsely activate entitlements or toast activation (GAP-6)', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);

    await page.goto('./?checkout=success&sku=ad_free_pass');
    await assertMenuVisible(page);

    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(false);
    expect(await hasEntitlementFlagInStorage(page, 'rivalPro')).toBe(false);
    expect(await hasEntitlementFlagInStorage(page, 'seasonPass')).toBe(false);
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(0);

    const toastText = (await page.locator('.toast').textContent().catch(() => '')) || '';
    expect(toastText).not.toMatch(/purchase activated/i);

    await page.goto('./?checkout=cancel');
    await assertMenuVisible(page);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(false);

    guard.assertClean();
  });

  test('T5-02: ?duel= -> GAME_OVER -> MAIN MENU resets HUD cleanly and stays consistent across Daily mode switch (GAP-7)', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);
    const duelParam = buildDuelParam({
      seed: 't5-duel-reset-seed',
      rivalName: 'Vega',
      rivalScore: 1400,
      checkpoints: [120, 260, 420, 650, 900, 1400],
    });

    await page.goto(withSandboxQuery({ duel: duelParam }));
    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toContainText("Beat Vega's 1400!");
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toContainText('+0 · VS Vega');

    // Play duel run to GAME_OVER -> return to MAIN MENU
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const backMenuBtn = page.getByRole('button', { name: 'MAIN MENU' });
    await tapControl(backMenuBtn);
    await assertMenuVisible(page);

    expect(parseNumericText(await byTestId(page, TEST_IDS.hudScore).textContent())).toBe(0);
    await expect(byTestId(page, TEST_IDS.hudCombo)).toHaveText('x1');
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toContainText('+0 · VS Vega');
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.btnPlay)).toContainText(/RACE RIVAL/i);

    // Switch to Daily mode from ?duel= menu, finish run, return to MAIN MENU -> duel menu state stays coherent
    await tapControl(byTestId(page, TEST_IDS.btnDaily));
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toBeHidden();
    await finishRunToGameOver(page, { dismissInterstitial: true });
    await tapControl(backMenuBtn);
    await assertMenuVisible(page);

    expect(parseNumericText(await byTestId(page, TEST_IDS.hudScore).textContent())).toBe(0);
    await expect(byTestId(page, TEST_IDS.hudCombo)).toHaveText('x1');
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toContainText('+0 · VS Vega');
    await expect(byTestId(page, TEST_IDS.btnPlay)).toContainText(/RACE RIVAL/i);

    // Clicking RACE RIVAL after Daily switch still launches Duel mode with live rival HUD
    await tapControl(byTestId(page, TEST_IDS.btnPlay));
    await expect(byTestId(page, TEST_IDS.btnPlay)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toBeVisible();

    guard.assertClean();
  });

  test('T5-03: navigator.share AbortError cancels cleanly without download while TypeError falls back to 9:16 PNG download', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);

    // Case A: AbortError -> no download, shows Share cancelled
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', {
        value: () => true,
        configurable: true,
      });
      Object.defineProperty(navigator, 'share', {
        value: async () => {
          throw new DOMException('User cancelled', 'AbortError');
        },
        configurable: true,
      });
    });

    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    let downloadFired = false;
    const onDownload = () => {
      downloadFired = true;
    };
    page.on('download', onDownload);

    await tapControl(byTestId(page, TEST_IDS.btnShareCard));
    await expect(page.locator('.toast')).toContainText(/Share cancelled/i);
    await page.waitForTimeout(250);
    expect(downloadFired).toBe(false);
    page.off('download', onDownload);

    // Case B: TypeError -> falls back to valid 9:16 PNG download
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', {
        value: async () => {
          throw new TypeError('Share unsupported for files');
        },
        configurable: true,
      });
    });

    const downloadPromise = page.waitForEvent('download');
    await tapControl(byTestId(page, TEST_IDS.btnShareCard));
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    expect(stream).not.toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    verifyPngBuffer9By16(Buffer.concat(chunks));

    guard.assertClean();
  });

  test('T5-04: keyboard Space/ArrowLeft/ArrowRight controls, right-click ignored, and adInFlight gates retry/menu (GAP-7)', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ mode: 'daily' }));
    await startRunFromMenu(page, 'daily');

    // Right-click on canvas must be ignored (no crash/error) and keyboard inputs work cleanly
    const canvas = byTestId(page, TEST_IDS.gameCanvas);
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.6, {
      button: 'right',
    });

    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(120);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(120);
    await page.keyboard.press('Space');
    await assertCanvasLiveness(page, 200);

    // Finish run to GAME_OVER -> trigger Double Daily ad -> verify retry & MAIN MENU are disabled while adInFlight
    await finishRunToGameOver(page, { dismissInterstitial: false });
    await tapControl(getDoubleDailyButton(page));
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeVisible({ timeout: 5_000 });
    await expect(byTestId(page, TEST_IDS.btnRetry)).toBeDisabled();
    await expect(page.getByRole('button', { name: 'MAIN MENU' })).toBeDisabled();

    // Claim ad reward and verify controls re-enable
    await expect(byTestId(page, TEST_IDS.btnAdClaim)).toBeEnabled({ timeout: 6_500 });
    await tapControl(byTestId(page, TEST_IDS.btnAdClaim));
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.btnRetry)).toBeEnabled();
    await expect(page.getByRole('button', { name: 'MAIN MENU' })).toBeEnabled();

    guard.assertClean();
  });

  test('T5-05: visibilitychange backgrounding/foregrounding stability and shop rapid checkout cancel/retry', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());

    // Open Shop -> select SKU -> cancel -> confirm
    await openShop(page);
    await tapControl(skuLocator(page, 'ad_free_pass'));
    await expect(byTestId(page, TEST_IDS.checkoutModal)).toBeVisible();
    await tapControl(byTestId(page, TEST_IDS.btnCheckoutCancel));
    await expect(byTestId(page, TEST_IDS.checkoutModal)).toBeHidden();
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(false);
    await tapControl(byTestId(page, TEST_IDS.btnCloseShop));

    // Start run, simulate background/foreground visibilitychange transitions mid-run
    await startRunFromMenu(page, 'classic');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        value: 'hidden',
        configurable: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
    });
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        value: 'visible',
        configurable: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await assertCanvasLiveness(page, 200);
    const stopState = await playUntilRunStops(page);
    if (stopState === 'REVIVE_OFFER') {
      await tapControl(byTestId(page, TEST_IDS.btnReviveSkip));
    }
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible({ timeout: 8_000 });

    const { domTransitionMs } = await measureInstantRetryMs(page);
    expect(domTransitionMs).toBeLessThan(200);
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeHidden();
    await assertCanvasLiveness(page, 200);

    guard.assertClean();
  });

  test('T5-06: offline query-string ?duel= navigation loads cleanly via Service Worker (GAP-2)', async ({
    page,
    context,
  }) => {
    const guard = attachErrorGuard(page);
    const duelParam = buildDuelParam({
      seed: 't5-sw-duel-seed',
      rivalName: 'Kira',
      rivalScore: 950,
      checkpoints: [100, 250, 450, 700, 950],
    });

    await page.goto(withSandboxQuery({ duel: duelParam }));
    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toContainText("Beat Kira's 950!");

    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready.catch(() => {});
      }
    });
    await page.waitForTimeout(500);

    await context.setOffline(true);
    await page.reload();
    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toContainText("Beat Kira's 950!");

    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });
    await context.setOffline(false);

    guard.assertClean({ allowConsoleNetworkErrors: true });
  });

  test('T5-07: CHALLENGE button never shows COPIED! when clipboard and execCommand both fail (GAP-7)', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async () => {
            throw new Error('Clipboard permission denied');
          },
        },
        configurable: true,
      });
      Document.prototype.execCommand = () => false;
    });

    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const shareBtn = byTestId(page, TEST_IDS.btnShareChallenge);
    await tapControl(shareBtn);
    await page.waitForTimeout(150);
    await expect(shareBtn).toHaveText('CHALLENGE');
    await expect(page.locator('.toast')).toContainText(/Copy failed/i);

    guard.assertClean();
  });
});
