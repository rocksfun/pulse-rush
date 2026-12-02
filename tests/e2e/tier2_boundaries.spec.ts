import { expect, test } from '@playwright/test';
import {
  buildDuelParam,
  buildOversizedDuelParam,
  MALFORMED_DUEL_PARAMS,
} from './helpers/duelPayload';
import {
  assertCanvasLiveness,
  completeSandboxAd,
  finishRunToGameOver,
  openShop,
  parseNumericText,
  performSandboxCheckout,
  playForPositiveScore,
  playUntilRunStops,
  retryFromGameOver,
  startRunFromMenu,
  tapCanvasRelative,
  tapControl,
} from './helpers/gameDriver';
import { byTestId, getDoubleDailyButton, skuLocator, TEST_IDS } from './helpers/selectors';
import {
  assertMenuVisible,
  assertNoHorizontalOverflow,
  attachErrorGuard,
  corruptAllLocalStorage,
  hasEntitlementFlagInStorage,
  snapshotLocalStorage,
  tamperEntitlementSignatureInStorage,
  withSandboxQuery,
} from './helpers/shareAndStorage';

test.describe('Tier 2 — Boundary, Negative & Adversarial Tests (40 tests)', () => {
  // =========================================================================
  // Group A: Malformed, Corrupt & Adversarial URL Inputs (10 tests)
  // =========================================================================

  test('T2-01: Invalid base64 ?duel= recovers cleanly to MENU with zero pageerrors', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ duel: MALFORMED_DUEL_PARAMS.invalidBase64 }));

    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toBeHidden();
    guard.assertClean();
  });

  test('T2-02: Truncated base64 ?duel= recovers cleanly without crashing', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ duel: MALFORMED_DUEL_PARAMS.truncatedBase64 }));

    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toBeHidden();
    guard.assertClean();
  });

  test('T2-03: Non-JSON base64 ?duel= recovers cleanly to MENU', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ duel: MALFORMED_DUEL_PARAMS.nonJsonBase64 }));

    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toBeHidden();
    guard.assertClean();
  });

  test('T2-04: Wrong schema version (v:99) in ?duel= is safely rejected', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ duel: MALFORMED_DUEL_PARAMS.wrongVersion }));

    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toBeHidden();
    guard.assertClean();
  });

  test('T2-05: Missing required seed field in ?duel= is safely rejected', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ duel: MALFORMED_DUEL_PARAMS.missingSeed }));

    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toBeHidden();
    guard.assertClean();
  });

  test('T2-06: Negative and NaN rivalScore in ?duel= never renders NaN or negative score', async ({ page }) => {
    const guard = attachErrorGuard(page);
    for (const badDuel of [MALFORMED_DUEL_PARAMS.negativeScore, MALFORMED_DUEL_PARAMS.stringScore]) {
      await page.goto(withSandboxQuery({ duel: badDuel }));
      await assertMenuVisible(page);
      const bodyText = (await page.locator('body').textContent()) || '';
      expect(bodyText).not.toMatch(/\bNaN\b/);
    }
    guard.assertClean();
  });

  test('T2-07: Non-array checkpoints in ?duel= never crashes MENU or gameplay start', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ duel: MALFORMED_DUEL_PARAMS.nonArrayCheckpoints }));

    await assertMenuVisible(page);
    await startRunFromMenu(page, 'classic');
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  test('T2-08: XSS payloads in duel rivalName never execute HTML/JS and render escaped text', async ({ page }) => {
    const guard = attachErrorGuard(page);
    for (const xssDuel of [MALFORMED_DUEL_PARAMS.xssImgOnerror, MALFORMED_DUEL_PARAMS.xssScriptTag]) {
      await page.goto(withSandboxQuery({ duel: xssDuel }));
      await assertMenuVisible(page);
      const xssFlag = await page.evaluate(
        () => (window as unknown as { __xssInjected?: number }).__xssInjected
      );
      expect(xssFlag).toBeUndefined();
    }
    guard.assertClean();
  });

  test('T2-09: Oversized ?duel= and ?seed= (up to >10KB locally, ~7.8KB under github.io CDN 8KB URI ceiling) load responsively without hanging', async ({ page }) => {
    const guard = attachErrorGuard(page);
    // GitHub Pages CDN enforces an 8,192-byte request-URI ceiling (HTTP 414 before SPA loads).
    // Locally / on non-github.io hosts we preserve >8KB ?duel= (11,654B) and 10KB ?seed=;
    // on *.github.io we test ~7.8KB payloads (total path+query <8,100B) that still exceed app caps
    // (MAX_CHECKPOINTS_LEN=1200, MAX_SEED_LENGTH=64).
    const isGitHubPages = /\.github\.io/i.test(process.env.BASE_URL ?? '');

    const hugeDuel = isGitHubPages
      ? buildDuelParam({
          seed: 'oversized-seed-' + 'x'.repeat(500),
          rivalName: 'GiantRival_' + 'R'.repeat(128),
          rivalScore: 999999,
          checkpoints: Array.from({ length: 1250 }, (_, i) => i + 1),
        })
      : buildOversizedDuelParam(1500);

    if (isGitHubPages) {
      expect(hugeDuel.length).toBeGreaterThan(7_500);
      expect(hugeDuel.length).toBeLessThan(8_000);
    } else {
      expect(hugeDuel.length).toBeGreaterThan(8_000);
    }
    await page.goto(withSandboxQuery({ duel: hugeDuel }));
    await assertMenuVisible(page);

    const hugeSeed = 'S'.repeat(isGitHubPages ? 7_800 : 10_240);
    await page.goto(withSandboxQuery({ seed: hugeSeed }));
    await assertMenuVisible(page);
    guard.assertClean();
  });

  test('T2-10: Unknown ?mode= and ?monetization= params fall back cleanly to classic Sandbox MENU', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./?mode=bogus_mode&monetization=unknown_provider');

    await assertMenuVisible(page);
    await startRunFromMenu(page, 'classic');
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  // =========================================================================
  // Group B: State Machine, Revive Cap, Early Ad Claim & Cooldown Boundaries (8 tests)
  // =========================================================================

  test('T2-11: 1x/run Revive cap via btn-revive-ad blocks second revive in same run', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    const first = await playUntilRunStops(page);
    expect(first).toBe('REVIVE_OFFER');
    await tapControl(byTestId(page, TEST_IDS.btnReviveAd));
    await completeSandboxAd(page);

    const second = await playUntilRunStops(page);
    expect(second).toBe('GAME_OVER');
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    guard.assertClean();
  });

  test('T2-12: 1x/run Revive cap via btn-revive-token blocks second revive in same run', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm', { closeShopAfter: true });

    await startRunFromMenu(page, 'classic');
    const first = await playUntilRunStops(page);
    expect(first).toBe('REVIVE_OFFER');
    await tapControl(byTestId(page, TEST_IDS.btnReviveToken));
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();

    const second = await playUntilRunStops(page);
    expect(second).toBe('GAME_OVER');
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(14);
    guard.assertClean();
  });

  test('T2-13: Zero-token revive guard prevents revive and keeps hud-tokens at 0', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    const stop = await playUntilRunStops(page);
    expect(stop).toBe('REVIVE_OFFER');
    const tokenBtn = byTestId(page, TEST_IDS.btnReviveToken);
    const disabled = await tokenBtn.isDisabled().catch(() => false);
    if (disabled) {
      await expect(tokenBtn).toBeDisabled();
    } else {
      await tokenBtn.tap({ force: true }).catch(() => {});
    }

    // Must not silently resume PLAYING on 0 tokens
    const stillInModal =
      (await byTestId(page, TEST_IDS.reviveModal).isVisible().catch(() => false)) ||
      (await byTestId(page, TEST_IDS.shopModal).isVisible().catch(() => false));
    expect(stillInModal).toBe(true);
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(0);
    guard.assertClean();
  });

  test('T2-14: Clicking btn-ad-claim before 3s countdown finishes does not grant revive or close ad-overlay', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await playUntilRunStops(page);

    await tapControl(byTestId(page, TEST_IDS.btnReviveAd));
    const overlay = byTestId(page, TEST_IDS.adOverlay);
    const claimBtn = byTestId(page, TEST_IDS.btnAdClaim);
    await expect(overlay).toBeVisible();

    // Immediately probe early claim at t < 1s
    await page.waitForTimeout(400);
    const disabled = await claimBtn.isDisabled().catch(() => false);
    if (disabled) {
      await expect(claimBtn).toBeDisabled();
    } else {
      await claimBtn.click({ force: true }).catch(() => {});
    }
    await expect(overlay).toBeVisible();

    // Complete remaining countdown cleanly
    await completeSandboxAd(page);
    guard.assertClean();
  });

  test('T2-15: Interstitial post-run ad is strictly absent on Run 1 when !adFree', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: false });

    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    guard.assertClean();
  });

  test('T2-16: Interstitial post-run ad is strictly absent on Run 2 when !adFree', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    await finishRunToGameOver(page, { dismissInterstitial: false });
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    await retryFromGameOver(page);

    await finishRunToGameOver(page, { dismissInterstitial: false });
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    guard.assertClean();
  });

  test('T2-17: Double Daily rewarded ad cannot be claimed twice on the same Daily run', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ mode: 'daily' }));
    await startRunFromMenu(page, 'daily');
    await playForPositiveScore(page, 3);
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const baseScore = parseNumericText(await byTestId(page, TEST_IDS.finalScore).textContent());
    expect(baseScore).toBeGreaterThan(0);

    const doubleBtn = getDoubleDailyButton(page);
    await expect(doubleBtn).toBeVisible();
    await tapControl(doubleBtn);
    await completeSandboxAd(page);

    const scoreAfterFirstDouble = parseNumericText(await byTestId(page, TEST_IDS.finalScore).textContent());
    expect(scoreAfterFirstDouble).toBeGreaterThanOrEqual(baseScore * 2);
    const stillVisible = await doubleBtn.isVisible().catch(() => false);
    if (stillVisible) {
      const isDisabled = await doubleBtn.isDisabled().catch(() => false);
      expect(isDisabled).toBe(true);
    }
    expect(parseNumericText(await byTestId(page, TEST_IDS.finalScore).textContent())).toBe(
      scoreAfterFirstDouble
    );
    guard.assertClean();
  });

  test('T2-18: Rapid double-tap on btn-play and btn-retry produces single clean transition', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());

    const playBtn = byTestId(page, TEST_IDS.btnPlay);
    await expect(playBtn).toBeVisible();
    const playBox = await playBtn.boundingBox();
    expect(playBox).not.toBeNull();
    await page.touchscreen.tap(playBox!.x + playBox!.width / 2, playBox!.y + playBox!.height / 2);
    await page.touchscreen.tap(playBox!.x + playBox!.width / 2, playBox!.y + playBox!.height / 2);
    await expect(playBtn).toBeHidden({ timeout: 5_000 });

    await finishRunToGameOver(page, { dismissInterstitial: true });
    const retryBtn = byTestId(page, TEST_IDS.btnRetry);
    await expect(retryBtn).toBeVisible();
    const retryBox = await retryBtn.boundingBox();
    expect(retryBox).not.toBeNull();
    await page.touchscreen.tap(retryBox!.x + retryBox!.width / 2, retryBox!.y + retryBox!.height / 2);
    await page.touchscreen.tap(retryBox!.x + retryBox!.width / 2, retryBox!.y + retryBox!.height / 2);
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeHidden({ timeout: 5_000 });
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  // =========================================================================
  // Group C: IAP, Checkout Integrity & localStorage Tamper/Corruption (10 tests)
  // =========================================================================

  test('T2-19: Cancelling checkout on sku-revive_tokens_15 grants zero tokens', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());

    const status = await performSandboxCheckout(page, 'revive_tokens_15', 'cancel', { closeShopAfter: true });
    expect(status).toMatch(/cancel|abort|declined|fail/i);
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(0);
    guard.assertClean();
  });

  test('T2-20: Cancelling checkout on sku-ad_free_pass leaves adFree=false (interstitial still triggers on run 3)', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await performSandboxCheckout(page, 'ad_free_pass', 'cancel', { closeShopAfter: true });

    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: false });
    await retryFromGameOver(page);
    await finishRunToGameOver(page, { dismissInterstitial: false });
    await retryFromGameOver(page);

    await playUntilRunStops(page);
    if (await byTestId(page, TEST_IDS.reviveModal).isVisible().catch(() => false)) {
      await tapControl(byTestId(page, TEST_IDS.btnReviveSkip));
    }
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeVisible({ timeout: 5_000 });
    await completeSandboxAd(page);
    guard.assertClean();
  });

  test('T2-21: Cancelled checkout remains zero-entitlement across page.reload()', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await performSandboxCheckout(page, 'revive_tokens_15', 'cancel', { closeShopAfter: true });

    await page.reload();
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(0);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(false);
    expect(await hasEntitlementFlagInStorage(page, 'rivalPro')).toBe(false);
    expect(await hasEntitlementFlagInStorage(page, 'seasonPass')).toBe(false);
    guard.assertClean();
  });

  test('T2-22: Double-tapping btn-checkout-confirm in one checkout session grants +15 tokens only once', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await openShop(page);
    await tapControl(skuLocator(page, 'revive_tokens_15'));
    await expect(byTestId(page, TEST_IDS.checkoutModal)).toBeVisible();

    const confirmBtn = byTestId(page, TEST_IDS.btnCheckoutConfirm);
    await expect(confirmBtn).toBeVisible();
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox).not.toBeNull();
    await page.touchscreen.tap(confirmBox!.x + confirmBox!.width / 2, confirmBox!.y + confirmBox!.height / 2);
    await page.touchscreen.tap(confirmBox!.x + confirmBox!.width / 2, confirmBox!.y + confirmBox!.height / 2);
    await page.waitForTimeout(300);

    if (await byTestId(page, TEST_IDS.shopModal).isVisible().catch(() => false)) {
      await tapControl(byTestId(page, TEST_IDS.btnCloseShop));
    }
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(15);
    guard.assertClean();
  });

  test('T2-23: Repeat consumable revive_tokens_15 purchases stack cleanly (15 -> 30)', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());

    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm');
    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm', { closeShopAfter: true });

    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(30);
    guard.assertClean();
  });

  test('T2-24: Repeat non-consumable ad_free_pass purchase remains idempotent', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());

    await performSandboxCheckout(page, 'ad_free_pass', 'confirm');
    await performSandboxCheckout(page, 'ad_free_pass', 'confirm', { closeShopAfter: true });

    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(true);
    guard.assertClean();
  });

  test('T2-25: Shop enforces $4.99 price floor with zero $0.99 micro-SKUs', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await openShop(page);

    const shopText = (await byTestId(page, TEST_IDS.shopModal).textContent()) || '';
    expect(shopText).not.toContain('$0.99');
    expect(shopText).toContain('$4.99');
    guard.assertClean();
  });

  test('T2-26: Tampered localStorage entitlement signature is rejected on reload', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    // Seed legitimate storage state first
    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm', { closeShopAfter: true });
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(15);

    const didTamper = await tamperEntitlementSignatureInStorage(page);
    expect(didTamper).toBe(true);

    await page.reload();
    // Forged 999 tokens / adFree must be rejected (tokens reset to 0 and forged flags cleared)
    const reloadedTokens = parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent());
    expect(reloadedTokens).toBe(0);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(false);
    expect(await hasEntitlementFlagInStorage(page, 'rivalPro')).toBe(false);
    expect(await hasEntitlementFlagInStorage(page, 'seasonPass')).toBe(false);
    const rawStorage = await snapshotLocalStorage(page);
    expect(Object.values(rawStorage).join('\n')).not.toContain('forged-invalid-signature-0000');
    guard.assertClean();
  });

  test('T2-27: Corrupt malformed JSON in all localStorage keys recovers cleanly to MENU', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await corruptAllLocalStorage(page);

    await page.reload();
    await assertMenuVisible(page);
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(0);
    guard.assertClean();
  });

  test('T2-28: Opening Shop and immediately tapping btn-close-shop preserves clean MENU state', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await openShop(page);
    await tapControl(byTestId(page, TEST_IDS.btnCloseShop));

    await expect(byTestId(page, TEST_IDS.shopModal)).toBeHidden();
    await assertMenuVisible(page);
    guard.assertClean();
  });

  // =========================================================================
  // Group D: Viewport, Permissions, Hardware API, Network & Offline Boundaries (12 tests)
  // =========================================================================

  test('T2-29: Smallest portrait viewport (320x568) has zero horizontal overflow across MENU, SHOP, CHECKOUT, and GAME_OVER', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(withSandboxQuery());
    await assertNoHorizontalOverflow(page);

    await openShop(page);
    await assertNoHorizontalOverflow(page);

    await tapControl(skuLocator(page, 'ad_free_pass'));
    await expect(byTestId(page, TEST_IDS.checkoutModal)).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await tapControl(byTestId(page, TEST_IDS.btnCheckoutCancel));
    if (await byTestId(page, TEST_IDS.shopModal).isVisible().catch(() => false)) {
      await tapControl(byTestId(page, TEST_IDS.btnCloseShop));
    }

    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });
    await assertNoHorizontalOverflow(page);
    guard.assertClean();
  });

  test('T2-30: Large portrait viewport (430x932) renders cleanly with zero horizontal overflow', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.setViewportSize({ width: 430, height: 932 });
    await page.goto(withSandboxQuery());

    await assertMenuVisible(page);
    await assertNoHorizontalOverflow(page);
    guard.assertClean();
  });

  test('T2-31: Landscape viewport (844x390) handles orientation resize without throwing errors', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(withSandboxQuery());

    await expect(byTestId(page, TEST_IDS.gameRoot)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.gameCanvas)).toBeVisible();
    await assertNoHorizontalOverflow(page);
    guard.assertClean();
  });

  test('T2-32: Denied navigator.clipboard.writeText fails gracefully on btn-share-challenge', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async () => {
            throw new DOMException('Clipboard denied', 'NotAllowedError');
          },
        },
        configurable: true,
      });
    });

    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    await tapControl(byTestId(page, TEST_IDS.btnShareChallenge));
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    guard.assertClean();
  });

  test('T2-33: Missing navigator.vibrate causes zero TypeError during Snap-Dash and shatter', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'vibrate', {
        value: undefined,
        configurable: true,
      });
    });

    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await tapCanvasRelative(page, 0.3, 0.72);
    await finishRunToGameOver(page, { dismissInterstitial: true });
    guard.assertClean();
  });

  test('T2-34: Throwing/locked AudioContext causes zero NotAllowedError or pageerror during gameplay', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.addInitScript(() => {
      const ThrowingAudio = function () {
        throw new DOMException('AudioContext blocked', 'NotAllowedError');
      };
      Object.defineProperty(window, 'AudioContext', { value: ThrowingAudio, configurable: true });
      Object.defineProperty(window, 'webkitAudioContext', { value: ThrowingAudio, configurable: true });
    });

    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await tapCanvasRelative(page, 0.5, 0.72);
    await finishRunToGameOver(page, { dismissInterstitial: true });
    guard.assertClean();
  });

  test('T2-35: Offline reload after Service Worker registration renders playable MENU', async ({ page, context }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await assertMenuVisible(page);

    // Wait briefly for Service Worker registration & cache install
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready.catch(() => {});
      }
    });
    await page.waitForTimeout(500);

    await context.setOffline(true);
    await page.reload();
    await assertMenuVisible(page);
    await startRunFromMenu(page, 'classic');
    await assertCanvasLiveness(page, 250);
    await context.setOffline(false);
    guard.assertClean({ allowConsoleNetworkErrors: true });
  });

  test('T2-36: Telemetry /api/events HTTP 500 failure does not block gameplay or trigger pageerror', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.route('**/api/events**', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' })
    );

    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    guard.assertClean({ allowConsoleNetworkErrors: true });
  });

  test('T2-37: Rapid 20-tap burst on game-canvas never produces NaN score or crashes engine', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    for (let i = 0; i < 20; i++) {
      const stopVisible =
        (await byTestId(page, TEST_IDS.reviveModal).isVisible().catch(() => false)) ||
        (await byTestId(page, TEST_IDS.gameoverModal).isVisible().catch(() => false));
      if (stopVisible) break;
      await tapCanvasRelative(page, i % 2 === 0 ? 0.35 : 0.65, 0.72).catch(() => {});
      await page.waitForTimeout(45);
    }

    const bodyText = (await page.locator('body').textContent()) || '';
    expect(bodyText).not.toMatch(/\bNaN\b/);
    guard.assertClean();
  });

  test('T2-38: Valid ?duel= with empty checkpoints array runs cleanly without NaN/Infinity in hud-rival-delta', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'EmptyGhost', rivalScore: 100, checkpoints: [] });
    await page.goto(withSandboxQuery({ duel }));
    await startRunFromMenu(page, 'classic');

    const deltaText = (await byTestId(page, TEST_IDS.hudRivalDelta).textContent().catch(() => '')) || '';
    expect(deltaText).not.toMatch(/NaN|Infinity/i);
    guard.assertClean();
  });

  test('T2-39: Empty ?seed= and unicode ?seed= initialize deterministic gameplay cleanly', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ seed: '' }));
    await assertMenuVisible(page);

    await page.goto(withSandboxQuery({ seed: '⚡pulse-测试-2026' }));
    await assertMenuVisible(page);
    await startRunFromMenu(page, 'classic');
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  test('T2-40: Total initial page transfer stays < 2 MB and rendered icons have non-zero dimensions', async ({ page }) => {
    const guard = attachErrorGuard(page);
    let totalBytes = 0;
    const bodyPromises: Promise<void>[] = [];

    page.on('response', (res) => {
      const p = (async () => {
        try {
          const headers = res.headers();
          const len = Number.parseInt(headers['content-length'] || '0', 10);
          if (Number.isFinite(len) && len > 0) {
            totalBytes += len;
          } else {
            const buf = await res.body().catch(() => Buffer.alloc(0));
            totalBytes += buf.byteLength;
          }
        } catch {
          // Ignore streaming/aborted responses
        }
      })();
      bodyPromises.push(p);
    });

    await page.goto('./');
    await page.waitForLoadState('networkidle');
    await assertMenuVisible(page);
    await Promise.allSettled(bodyPromises);

    expect(totalBytes).toBeGreaterThan(0);
    expect(totalBytes).toBeLessThan(2 * 1024 * 1024);

    const brokenImages = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      return imgs.filter((img) => !img.complete || img.naturalWidth === 0).length;
    });
    expect(brokenImages).toBe(0);
    guard.assertClean();
  });
});
