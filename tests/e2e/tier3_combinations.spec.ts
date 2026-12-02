import { expect, test } from '@playwright/test';
import { buildDuelParam, decodeDuelParam, extractDuelParamFromText } from './helpers/duelPayload';
import {
  assertCanvasLiveness,
  completeSandboxAd,
  finishRunToGameOver,
  measureInstantRetryMs,
  openShop,
  parseNumericText,
  performSandboxCheckout,
  playForPositiveScore,
  playUntilRunStops,
  retryFromGameOver,
  startRunFromMenu,
  tapControl,
} from './helpers/gameDriver';
import {
  byTestId,
  getDoubleDailyButton,
  getRivalLedgerDialog,
  skuLocator,
  TEST_IDS,
} from './helpers/selectors';
import {
  assertControlVisibleAndInsideViewport,
  assertNoHorizontalOverflow,
  attachErrorGuard,
  grantClipboardPermissions,
  hasEntitlementFlagInStorage,
  readClipboardText,
  withSandboxQuery,
} from './helpers/shareAndStorage';

test.describe('Tier 3 — Pairwise Cross-Feature Combinations (9 tests)', () => {
  test('T3-01: Daily Mode + Rewarded Ad Revive preserves Daily score and resumes PLAYING', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ mode: 'daily' }));
    await startRunFromMenu(page, 'daily');

    const { score } = await playForPositiveScore(page, 3, { ensurePlaying: true });
    expect(score).toBeGreaterThan(0);
    if (await byTestId(page, TEST_IDS.gameoverModal).isVisible().catch(() => false)) {
      await retryFromGameOver(page);
    }

    const scoreBefore = parseNumericText(await byTestId(page, TEST_IDS.hudScore).textContent());
    expect(scoreBefore).toBeGreaterThan(0);
    const stopState = await playUntilRunStops(page);
    expect(stopState).toBe('REVIVE_OFFER');

    await tapControl(byTestId(page, TEST_IDS.btnReviveAd));
    await completeSandboxAd(page);

    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudScore).textContent())).toBeGreaterThanOrEqual(
      scoreBefore
    );
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  test('T3-02: Daily Mode + Rewarded Double Daily + Wordle Emoji Share Challenge', async ({ page, context }) => {
    const guard = attachErrorGuard(page);
    await grantClipboardPermissions(context);
    await page.goto(withSandboxQuery({ mode: 'daily' }));
    await startRunFromMenu(page, 'daily');
    await playForPositiveScore(page, 3);
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const baseScore = parseNumericText(await byTestId(page, TEST_IDS.finalScore).textContent());
    expect(baseScore).toBeGreaterThan(0);
    await tapControl(getDoubleDailyButton(page));
    await completeSandboxAd(page);

    const doubledScore = parseNumericText(await byTestId(page, TEST_IDS.finalScore).textContent());
    expect(doubledScore).toBeGreaterThanOrEqual(baseScore * 2);

    await tapControl(byTestId(page, TEST_IDS.btnShareChallenge));
    const copied = await readClipboardText(page);
    const param = extractDuelParamFromText(copied);
    expect(param).not.toBeNull();
    const decoded = decodeDuelParam(param!);
    expect(decoded.v).toBe(1);
    expect(decoded.rivalScore).toBeGreaterThanOrEqual(baseScore);
    guard.assertClean();
  });

  test('T3-03: Duel Link + Ad-Free Pass waives interstitials across 3+ duel retries while keeping delta HUD & Ledger', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'Kira', rivalScore: 1800 });
    await page.goto(withSandboxQuery({ duel }));
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toContainText(/Kira/i);

    await performSandboxCheckout(page, 'ad_free_pass', 'confirm', { closeShopAfter: true });
    await startRunFromMenu(page, 'classic');

    for (let run = 1; run <= 3; run++) {
      await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toBeVisible();
      await finishRunToGameOver(page, { dismissInterstitial: false });
      await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
      if (run < 3) {
        await retryFromGameOver(page);
      }
    }

    await page.goto(withSandboxQuery());
    await tapControl(byTestId(page, TEST_IDS.btnRivals));
    await expect(getRivalLedgerDialog(page)).toContainText(/Kira/i);
    guard.assertClean();
  });

  test('T3-04: Duel Link + Revive Tokens (15x) revives mid-duel preserving hud-rival-delta and decrements tokens', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'Vex', rivalScore: 950 });
    await page.goto(withSandboxQuery({ duel }));

    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm', { closeShopAfter: true });
    await startRunFromMenu(page, 'classic');
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toBeVisible();

    const stop = await playUntilRunStops(page);
    expect(stop).toBe('REVIVE_OFFER');
    await tapControl(byTestId(page, TEST_IDS.btnReviveToken));

    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toBeVisible();
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(14);
    guard.assertClean();
  });

  test('T3-05: Rival Pro Bundle + Duel Link + Reload persists entitlement and launches duel cleanly', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'Sora', rivalScore: 1500 });
    await page.goto(withSandboxQuery({ duel }));
    await performSandboxCheckout(page, 'rival_pro_bundle', 'confirm', { closeShopAfter: true });

    await page.reload();
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toContainText(/Sora/i);
    expect(await hasEntitlementFlagInStorage(page, 'rivalPro')).toBe(true);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(true);

    await startRunFromMenu(page, 'classic');
    await expect(byTestId(page, TEST_IDS.hudRivalDelta)).toBeVisible();
    guard.assertClean();
  });

  test('T3-06: Season Pass + Daily Mode + 3+ Daily runs waives interstitials across runs', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ mode: 'daily' }));
    await performSandboxCheckout(page, 'season_pass', 'confirm', { closeShopAfter: true });

    await page.reload();
    await startRunFromMenu(page, 'daily');
    for (let run = 1; run <= 3; run++) {
      await finishRunToGameOver(page, { dismissInterstitial: false });
      await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
      if (run < 3) {
        await retryFromGameOver(page);
      }
    }
    guard.assertClean();
  });

  test('T3-07: Checkout Cancel + Instant Retry + Rewarded Ad Revive executes cleanly with 0 tokens', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await performSandboxCheckout(page, 'revive_tokens_15', 'cancel', { closeShopAfter: true });
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(0);

    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });
    await measureInstantRetryMs(page);

    const stop = await playUntilRunStops(page);
    expect(stop).toBe('REVIVE_OFFER');
    await tapControl(byTestId(page, TEST_IDS.btnReviveAd));
    await completeSandboxAd(page);
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  test('T3-08: Offline Mode (SW active) + Classic Retry + Wordle Emoji Preview works without network', async ({ page, context }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready.catch(() => {});
      }
    });
    await page.waitForTimeout(500);

    await context.setOffline(true);
    await page.reload();
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const preview = byTestId(page, TEST_IDS.emojiPreview);
    await expect(preview).toBeVisible();
    expect(((await preview.textContent()) || '').trim().length).toBeGreaterThan(5);

    const { domTransitionMs } = await measureInstantRetryMs(page);
    expect(domTransitionMs).toBeLessThan(200);
    await context.setOffline(false);
    guard.assertClean({ allowConsoleNetworkErrors: true });
  });

  test('T3-09: Small Viewport (320x568) + Duel Banner + Shop Checkout renders unclipped with 0 overflow', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.setViewportSize({ width: 320, height: 568 });
    const duel = buildDuelParam({ rivalName: 'MiniVP', rivalScore: 777 });
    await page.goto(withSandboxQuery({ duel }));

    await expect(byTestId(page, TEST_IDS.rivalBanner)).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await openShop(page);
    await assertNoHorizontalOverflow(page);
    await tapControl(skuLocator(page, 'ad_free_pass'));
    await expect(byTestId(page, TEST_IDS.checkoutModal)).toBeVisible();
    await assertControlVisibleAndInsideViewport(page, byTestId(page, TEST_IDS.btnCheckoutConfirm));
    await assertControlVisibleAndInsideViewport(page, byTestId(page, TEST_IDS.btnCheckoutCancel));
    await assertNoHorizontalOverflow(page);
    guard.assertClean();
  });
});
