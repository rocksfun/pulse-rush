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
  tapCanvasRelative,
  tapControl,
} from './helpers/gameDriver';
import {
  byTestId,
  discoverComplianceLinks,
  getDoubleDailyButton,
  getRivalLedgerDialog,
  getSendRevengeButton,
  skuLocator,
  TEST_IDS,
} from './helpers/selectors';
import {
  assertControlVisibleAndInsideViewport,
  assertMenuVisible,
  assertNoHorizontalOverflow,
  attachErrorGuard,
  disableNavigatorShare,
  getEntitlementFromStorage,
  grantClipboardPermissions,
  hasEntitlementFlagInStorage,
  instrumentNavigatorShare,
  readClipboardText,
  snapshotLocalStorage,
  verifyPngBuffer9By16,
  withSandboxQuery,
} from './helpers/shareAndStorage';

test.describe('Tier 1 — Core Feature Acceptance (42 tests)', () => {
  // =========================================================================
  // Area 1: Core 1-Thumb Play, Timing & Sub-0.2s Retry (F2/F3) — 7 tests
  // =========================================================================

  test('T1-01: Default entry boots directly into ready-to-play MENU with zero tutorial walls', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');

    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.shopModal)).toBeHidden();
    guard.assertClean();
  });

  test('T1-02: Tapping btn-play transitions MENU -> PLAYING and hides menu overlay', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');

    await startRunFromMenu(page, 'classic');
    await expect(byTestId(page, TEST_IDS.btnPlay)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.gameCanvas)).toBeVisible();
    guard.assertClean();
  });

  test('T1-03: Touch tap on bottom 60% thumb-zone of game-canvas triggers Snap-Dash without scrolling', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');
    await startRunFromMenu(page, 'classic');

    await tapCanvasRelative(page, 0.35, 0.72);
    await tapCanvasRelative(page, 0.65, 0.78);
    await assertCanvasLiveness(page, 250);

    const scrollY = await page.evaluate(() => window.scrollY);
    expect(scrollY).toBe(0);
    guard.assertClean();
  });

  test('T1-04: Active gameplay displays live hud-score, hud-combo, and hud-tokens counters', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');
    await startRunFromMenu(page, 'classic');

    await expect(byTestId(page, TEST_IDS.hudScore)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.hudCombo)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.hudTokens)).toBeVisible();
    guard.assertClean();
  });

  test('T1-05: Clearing gates increments hud-score above 0 and updates hud-combo', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    const { score, comboText: capturedComboText } = await playForPositiveScore(page, 3, {
      ensurePlaying: true,
    });
    expect(score).toBeGreaterThan(0);

    const hudCombo = byTestId(page, TEST_IDS.hudCombo);
    await expect(hudCombo).toBeVisible();
    const comboText = ((await hudCombo.textContent()) || capturedComboText).trim();
    expect(comboText.length).toBeGreaterThan(0);
    guard.assertClean();
  });

  test('T1-06: MISS collision opens REVIVE_OFFER and btn-revive-skip transitions to GAME_OVER with final-score', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    const stopState = await playUntilRunStops(page);
    expect(stopState).toBe('REVIVE_OFFER');
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeVisible();

    await tapControl(byTestId(page, TEST_IDS.btnReviveSkip));
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.finalScore)).toBeVisible();
    const finalText = (await byTestId(page, TEST_IDS.finalScore).textContent()) || '';
    expect(finalText).toMatch(/\d+/);
    guard.assertClean();
  });

  test('T1-07: Tapping btn-retry on GAME_OVER restarts PLAYING in <0.2s with score reset to 0', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const { wallMs, domTransitionMs } = await measureInstantRetryMs(page);
    expect(domTransitionMs).toBeLessThan(200);
    expect(wallMs).toBeLessThan(1_000);

    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeHidden();
    const resetScore = parseNumericText(await byTestId(page, TEST_IDS.hudScore).textContent());
    expect(resetScore).toBe(0);
    guard.assertClean();
  });

  // =========================================================================
  // Area 2: Daily UTC Seed Mode (F2/F6) — 5 tests
  // =========================================================================

  test('T1-08: Navigating to ./?mode=daily displays DAILY #N UTC challenge indicator', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./?mode=daily');

    await expect(byTestId(page, TEST_IDS.gameRoot)).toBeVisible();
    const dailyBtnText = (await byTestId(page, TEST_IDS.btnDaily).textContent().catch(() => '')) || '';
    const bodyText = (await byTestId(page, TEST_IDS.gameRoot).textContent()) || '';
    expect(`${dailyBtnText} ${bodyText}`).toMatch(/DAILY\s*#?\d+/i);
    guard.assertClean();
  });

  test('T1-09: Tapping btn-daily from MENU enters Daily UTC mode and launches run', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');

    const dailyLabel = (await byTestId(page, TEST_IDS.btnDaily).textContent()) || '';
    expect(dailyLabel).toMatch(/DAILY\s*#?\d+/i);

    await startRunFromMenu(page, 'daily');
    await expect(byTestId(page, TEST_IDS.btnPlay)).toBeHidden();
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  test('T1-10: Daily UTC seed is deterministic across two independent browser contexts', async ({ browser }) => {
    const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const guardA = attachErrorGuard(pageA);
    const guardB = attachErrorGuard(pageB);

    await pageA.goto('./?mode=daily');
    await pageB.goto('./?mode=daily');

    const labelA = ((await byTestId(pageA, TEST_IDS.btnDaily).textContent()) || '').trim();
    const labelB = ((await byTestId(pageB, TEST_IDS.btnDaily).textContent()) || '').trim();
    expect(labelA).toMatch(/DAILY\s*#?\d+/i);
    expect(labelA).toBe(labelB);

    guardA.assertClean();
    guardB.assertClean();
    await ctxA.close();
    await ctxB.close();
  });

  test('T1-11: Completing a Daily run persists Daily score/streak state in localStorage across reload', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery({ mode: 'daily' }));
    await startRunFromMenu(page, 'daily');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const beforeStorage = await snapshotLocalStorage(page);
    const beforeDailyKeys = Object.keys(beforeStorage).filter((key) =>
      /daily|streak|best|score/i.test(`${key}=${beforeStorage[key]}`)
    );
    expect(beforeDailyKeys.length).toBeGreaterThan(0);

    await page.reload();
    const afterStorage = await snapshotLocalStorage(page);
    const afterDailyText = Object.entries(afterStorage)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    expect(afterDailyText).toMatch(/daily|streak|best|score/i);
    for (const key of beforeDailyKeys) {
      expect(afterStorage[key]).toBe(beforeStorage[key]);
    }
    guard.assertClean();
  });

  test('T1-12: Daily GAME_OVER offers Double Daily (rewarded_double_daily) and doubles points via 3s Sandbox Ad', async ({ page }) => {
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
    const doubledScore = parseNumericText(await byTestId(page, TEST_IDS.finalScore).textContent());
    expect(doubledScore).toBeGreaterThanOrEqual(baseScore * 2);
    guard.assertClean();
  });

  // =========================================================================
  // Area 3: Async Rival Duel Link, Ghost HUD & Rival Ledger (F5) — 6 tests
  // =========================================================================

  test('T1-13: Navigating to ./?duel=<base64url> renders rival-banner with Beat <rivalName> score', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'Maya', rivalScore: 1200 });
    await page.goto(withSandboxQuery({ duel }));

    const banner = byTestId(page, TEST_IDS.rivalBanner);
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/Maya/i);
    await expect(banner).toContainText(/1,?200/);
    guard.assertClean();
  });

  test('T1-14: Starting a duel run enters PLAYING with visible live hud-rival-delta indicator', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'Kai', rivalScore: 800, checkpoints: [80, 180, 320, 500, 800] });
    await page.goto(withSandboxQuery({ duel }));
    await startRunFromMenu(page, 'classic');

    const deltaHud = byTestId(page, TEST_IDS.hudRivalDelta);
    await expect(deltaHud).toBeVisible();
    const deltaText = (await deltaHud.textContent()) || '';
    expect(deltaText).toMatch(/[+-]?\d+|AHEAD|BEHIND/i);
    guard.assertClean();
  });

  test('T1-15: Duel gameplay renders animated canvas frames while racing the live Rival Ghost orb', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'Nova', rivalScore: 600, checkpoints: [60, 150, 280, 440, 600] });
    await page.goto(withSandboxQuery({ duel }));
    await startRunFromMenu(page, 'classic');

    await assertCanvasLiveness(page, 250);
    await tapCanvasRelative(page, 0.5, 0.72);
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  test('T1-16: Completing a duel run updates Head-to-Head Rival Ledger (btn-rivals) with rival outcome', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'Zara', rivalScore: 5000, checkpoints: [200, 600, 1400, 3000, 5000] });
    await page.goto(withSandboxQuery({ duel }));
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    await retryFromGameOver(page);
    await page.goto(withSandboxQuery());

    await tapControl(byTestId(page, TEST_IDS.btnRivals));
    const ledger = getRivalLedgerDialog(page);
    await expect(ledger).toBeVisible();
    await expect(ledger).toContainText(/Zara/i);
    await expect(ledger).toContainText(/\d+\s*[-–]\s*\d+|W|L/i);
    guard.assertClean();
  });

  test('T1-17: Rival Ledger W-L history persists in localStorage across page.reload()', async ({ page }) => {
    const guard = attachErrorGuard(page);
    const duel = buildDuelParam({ rivalName: 'Orion', rivalScore: 4200, checkpoints: [300, 900, 2100, 4200] });
    await page.goto(withSandboxQuery({ duel }));
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    await page.reload();
    await tapControl(byTestId(page, TEST_IDS.btnRivals));
    const ledger = getRivalLedgerDialog(page);
    await expect(ledger).toBeVisible();
    await expect(ledger).toContainText(/Orion/i);
    guard.assertClean();
  });

  test('T1-18: Rival Ledger SEND REVENGE produces a valid ?duel=<base64url> challenge payload', async ({ page, context }) => {
    const guard = attachErrorGuard(page);
    await grantClipboardPermissions(context);

    const duel = buildDuelParam({ rivalName: 'Echo', rivalScore: 3000, checkpoints: [150, 450, 1200, 3000] });
    await page.goto(withSandboxQuery({ duel }));
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    await page.goto(withSandboxQuery());
    await tapControl(byTestId(page, TEST_IDS.btnRivals));
    const ledger = getRivalLedgerDialog(page);
    await expect(ledger).toBeVisible();

    const revengeBtn = getSendRevengeButton(page);
    await expect(revengeBtn).toBeVisible();
    await tapControl(revengeBtn);

    const copied = await readClipboardText(page);
    const extractedParam = extractDuelParamFromText(copied);
    expect(extractedParam).not.toBeNull();
    const decoded = decodeDuelParam(extractedParam!);
    expect(decoded.v).toBe(1);
    expect(typeof decoded.seed).toBe('string');
    expect(typeof decoded.rivalScore).toBe('number');
    expect(Array.isArray(decoded.checkpoints)).toBe(true);
    guard.assertClean();
  });

  // =========================================================================
  // Area 4: Wordle Emoji Summary & 9:16 PNG Social Share (F6) — 5 tests
  // =========================================================================

  test('T1-19: GAME_OVER displays non-empty Wordle-style emoji-preview run log', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const preview = byTestId(page, TEST_IDS.emojiPreview);
    await expect(preview).toBeVisible();
    const previewText = ((await preview.textContent()) || '').trim();
    expect(previewText.length).toBeGreaterThan(5);
    expect(previewText).toMatch(/PULSE RUSH|⚡|🟩|🟨|🟦|💥|🔥/i);
    guard.assertClean();
  });

  test('T1-20: Clicking btn-share-challenge copies share text with ?duel= challenge link to clipboard', async ({ page, context }) => {
    const guard = attachErrorGuard(page);
    await grantClipboardPermissions(context);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    await tapControl(byTestId(page, TEST_IDS.btnShareChallenge));
    const clipboardText = await readClipboardText(page);
    expect(clipboardText.length).toBeGreaterThan(10);
    expect(clipboardText).toMatch(/[?&]duel=[A-Za-z0-9_-]+/);
    guard.assertClean();
  });

  test('T1-21: Copied ?duel= URL decodes to valid schema {v:1, seed, rivalName, rivalScore, checkpoints}', async ({ page, context }) => {
    const guard = attachErrorGuard(page);
    await grantClipboardPermissions(context);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    await tapControl(byTestId(page, TEST_IDS.btnShareChallenge));
    const clipboardText = await readClipboardText(page);
    const param = extractDuelParamFromText(clipboardText);
    expect(param).not.toBeNull();

    const decoded = decodeDuelParam(param!);
    expect(decoded.v).toBe(1);
    expect(typeof decoded.seed).toBe('string');
    expect(decoded.seed.length).toBeGreaterThan(0);
    expect(typeof decoded.rivalName).toBe('string');
    expect(decoded.rivalName.length).toBeGreaterThan(0);
    expect(typeof decoded.rivalScore).toBe('number');
    expect(decoded.rivalScore).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(decoded.checkpoints)).toBe(true);
    guard.assertClean();
  });

  test('T1-22: Clicking btn-share-card generates a 9:16 PNG and invokes navigator.share when supported', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await instrumentNavigatorShare(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    await tapControl(byTestId(page, TEST_IDS.btnShareCard));
    await page.waitForTimeout(300);

    const shareCall = await page.evaluate(
      () => (window as unknown as { __lastShareCall?: { fileCount: number; fileType: string; fileSize: number } }).__lastShareCall
    );
    expect(shareCall).toBeDefined();
    expect(shareCall?.fileCount).toBe(1);
    expect(shareCall?.fileType).toBe('image/png');
    expect(shareCall?.fileSize).toBeGreaterThan(2048);
    guard.assertClean();
  });

  test('T1-23: Clicking btn-share-card falls back to downloading a valid 9:16 PNG when navigator.share is unavailable', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await disableNavigatorShare(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: true });

    const downloadPromise = page.waitForEvent('download');
    await tapControl(byTestId(page, TEST_IDS.btnShareCard));
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.png$/i);

    const stream = await download.createReadStream();
    expect(stream).not.toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const pngBuffer = Buffer.concat(chunks);
    const dims = verifyPngBuffer9By16(pngBuffer);
    expect(dims.height).toBeGreaterThan(dims.width);
    guard.assertClean();
  });

  // =========================================================================
  // Area 5: Sandbox Rewarded Ad Revive & Interstitial Cooldown (F7) — 6 tests
  // =========================================================================

  test('T1-24: Sandbox mode operates autonomously via ?monetization=sandbox without live credentials', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    const stopState = await playUntilRunStops(page);
    expect(stopState).toBe('REVIVE_OFFER');
    await expect(byTestId(page, TEST_IDS.btnReviveAd)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.btnReviveAd)).toBeEnabled();
    guard.assertClean();
  });

  test('T1-25: Clicking btn-revive-ad opens ad-overlay with visible ad-countdown', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await playUntilRunStops(page);

    await tapControl(byTestId(page, TEST_IDS.btnReviveAd));
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeVisible();
    await expect(byTestId(page, TEST_IDS.adCountdown)).toBeVisible();
    guard.assertClean();
  });

  test('T1-26: Sandbox ad-countdown runs 3s before enabling btn-ad-claim', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');
    await playUntilRunStops(page);

    await tapControl(byTestId(page, TEST_IDS.btnReviveAd));
    await completeSandboxAd(page, { verifyEarlyClaimBlocked: true });
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    guard.assertClean();
  });

  test('T1-27: Claiming Sandbox Rewarded Ad closes ad-overlay and resumes PLAYING preserving score', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    const { score } = await playForPositiveScore(page, 3, { ensurePlaying: true });
    expect(score).toBeGreaterThan(0);
    if (await byTestId(page, TEST_IDS.gameoverModal).isVisible().catch(() => false)) {
      await retryFromGameOver(page);
    }

    const scoreBeforeCrash = parseNumericText(await byTestId(page, TEST_IDS.hudScore).textContent());
    expect(scoreBeforeCrash).toBeGreaterThan(0);

    const stopState = await playUntilRunStops(page);
    expect(stopState).toBe('REVIVE_OFFER');

    await tapControl(byTestId(page, TEST_IDS.btnReviveAd));
    await completeSandboxAd(page);
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeHidden();
    const scoreAfterRevive = parseNumericText(await byTestId(page, TEST_IDS.hudScore).textContent());
    expect(scoreAfterRevive).toBeGreaterThanOrEqual(scoreBeforeCrash);
    await assertCanvasLiveness(page, 250);
    guard.assertClean();
  });

  test('T1-28: Rewarded Revive is strictly capped at 1x per run (2nd MISS goes straight to GAME_OVER)', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    const firstStop = await playUntilRunStops(page);
    expect(firstStop).toBe('REVIVE_OFFER');
    await tapControl(byTestId(page, TEST_IDS.btnReviveAd));
    await completeSandboxAd(page);

    const secondStop = await playUntilRunStops(page);
    expect(secondStop).toBe('GAME_OVER');
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    if (await byTestId(page, TEST_IDS.adOverlay).isVisible().catch(() => false)) {
      await completeSandboxAd(page);
    }
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    guard.assertClean();
  });

  test('T1-29: interstitial_post_run respects >=3 runs cooldown when !adFree', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await startRunFromMenu(page, 'classic');

    // Run 1: no interstitial
    await finishRunToGameOver(page, { dismissInterstitial: false });
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    await retryFromGameOver(page);

    // Run 2: no interstitial
    await finishRunToGameOver(page, { dismissInterstitial: false });
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    await retryFromGameOver(page);

    // Run 3: interstitial triggers on 3rd completed run
    await playUntilRunStops(page);
    if (await byTestId(page, TEST_IDS.reviveModal).isVisible().catch(() => false)) {
      await tapControl(byTestId(page, TEST_IDS.btnReviveSkip));
    }
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeVisible({ timeout: 5_000 });
    await completeSandboxAd(page);
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();
    guard.assertClean();
  });

  // =========================================================================
  // Area 6: Sandbox IAP Shop, Checkout & Signed Entitlements (F8) — 7 tests
  // =========================================================================

  test('T1-30: Clicking btn-shop displays all 4 canonical SKUs ($4.99 - $9.99)', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await openShop(page);

    await expect(skuLocator(page, 'ad_free_pass')).toBeVisible();
    await expect(skuLocator(page, 'rival_pro_bundle')).toBeVisible();
    await expect(skuLocator(page, 'season_pass')).toBeVisible();
    await expect(skuLocator(page, 'revive_tokens_15')).toBeVisible();

    const shopText = (await byTestId(page, TEST_IDS.shopModal).textContent()) || '';
    expect(shopText).toContain('$4.99');
    expect(shopText).toContain('$7.99');
    expect(shopText).toContain('$9.99');
    guard.assertClean();
  });

  test('T1-31: Purchasing sku-ad_free_pass via Sandbox Checkout grants adFree and updates checkout-status', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    const status = await performSandboxCheckout(page, 'ad_free_pass', 'confirm', { closeShopAfter: true });
    expect(status).toMatch(/success|complete|unlocked|active|confirmed/i);

    // Verify Ad-Free waives interstitial across 3 runs
    await startRunFromMenu(page, 'classic');
    for (let run = 1; run <= 3; run++) {
      await finishRunToGameOver(page, { dismissInterstitial: false });
      await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
      if (run < 3) {
        await retryFromGameOver(page);
      }
    }
    guard.assertClean();
  });

  test('T1-32: Purchasing sku-rival_pro_bundle via Sandbox Checkout grants rivalPro + adFree', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    const status = await performSandboxCheckout(page, 'rival_pro_bundle', 'confirm');
    expect(status).toMatch(/success|complete|unlocked|active|confirmed/i);

    const entitlement = await getEntitlementFromStorage(page);
    expect(entitlement).not.toBeNull();
    expect(await hasEntitlementFlagInStorage(page, 'rivalPro')).toBe(true);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(true);
    expect(Array.isArray(entitlement?.unlockedSkins)).toBe(true);
    expect((entitlement?.unlockedSkins as unknown[]).length).toBeGreaterThan(0);
    expect(typeof entitlement?.activeSkin).toBe('string');
    expect((entitlement?.activeSkin as string).trim().length).toBeGreaterThan(0);
    guard.assertClean();
  });

  test('T1-33: Purchasing sku-season_pass via Sandbox Checkout grants seasonPass + adFree', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    const status = await performSandboxCheckout(page, 'season_pass', 'confirm');
    expect(status).toMatch(/success|complete|unlocked|active|confirmed/i);

    const entitlement = await getEntitlementFromStorage(page);
    expect(entitlement).not.toBeNull();
    expect(await hasEntitlementFlagInStorage(page, 'seasonPass')).toBe(true);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(true);
    expect(Array.isArray(entitlement?.unlockedSkins)).toBe(true);
    expect((entitlement?.unlockedSkins as unknown[]).length).toBeGreaterThan(0);
    expect(typeof entitlement?.activeSkin).toBe('string');
    expect((entitlement?.activeSkin as string).trim().length).toBeGreaterThan(0);
    guard.assertClean();
  });

  test('T1-34: Purchasing sku-revive_tokens_15 via Sandbox Checkout credits +15 to hud-tokens', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());

    const initialTokens = parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent());
    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm', { closeShopAfter: true });

    const updatedTokens = parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent());
    expect(updatedTokens).toBe(initialTokens + 15);
    guard.assertClean();
  });

  test('T1-35: Purchased entitlements persist in localStorage across page.reload()', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm', { closeShopAfter: true });
    await performSandboxCheckout(page, 'ad_free_pass', 'confirm', { closeShopAfter: true });

    await page.reload();
    const persistedTokens = parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent());
    expect(persistedTokens).toBe(15);

    const entitlement = await getEntitlementFromStorage(page);
    expect(entitlement).not.toBeNull();
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(true);
    expect(typeof entitlement?.signature).toBe('string');
    expect((entitlement?.signature as string).trim().length).toBeGreaterThan(0);
    guard.assertClean();
  });

  test('T1-36: btn-revive-token consumes 1 token and resumes PLAYING; btn-close-shop closes shop cleanly', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm', { closeShopAfter: true });
    await expect(byTestId(page, TEST_IDS.shopModal)).toBeHidden();

    await startRunFromMenu(page, 'classic');
    const stopState = await playUntilRunStops(page);
    expect(stopState).toBe('REVIVE_OFFER');

    await tapControl(byTestId(page, TEST_IDS.btnReviveToken));
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();

    const remainingTokens = parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent());
    expect(remainingTokens).toBe(14);
    guard.assertClean();
  });

  // =========================================================================
  // Area 7: Responsive Portrait Mobile Shell, PWA Offline & Compliance (F4/F9) — 6 tests
  // =========================================================================

  test('T1-37: 100dvh portrait layout fits 390x844 without horizontal overflow and sets touch-action: none', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');
    await assertNoHorizontalOverflow(page);

    const touchActions = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="game-root"]');
      const canvas = document.querySelector('[data-testid="game-canvas"]');
      return {
        rootTouch: root ? window.getComputedStyle(root).touchAction : '',
        canvasTouch: canvas ? window.getComputedStyle(canvas).touchAction : '',
      };
    });
    expect(touchActions.canvasTouch).toBe('none');
    expect(['none', 'manipulation']).toContain(touchActions.rootTouch);
    guard.assertClean();
  });

  test('T1-38: Responsive portrait fit across 320x568 (SE) and 430x932 (Pro Max) keeps Menu controls unclipped', async ({ page }) => {
    const guard = attachErrorGuard(page);

    for (const vp of [
      { width: 320, height: 568 },
      { width: 430, height: 932 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('./');
      await assertNoHorizontalOverflow(page);
      await assertControlVisibleAndInsideViewport(page, byTestId(page, TEST_IDS.btnPlay));
      await assertControlVisibleAndInsideViewport(page, byTestId(page, TEST_IDS.btnDaily));
      await assertControlVisibleAndInsideViewport(page, byTestId(page, TEST_IDS.btnShop));
      await assertControlVisibleAndInsideViewport(page, byTestId(page, TEST_IDS.btnRivals));
    }
    guard.assertClean();
  });

  test('T1-39: PWA manifest.json resolves HTTP 200 with valid JSON and subpath-safe ./ paths', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');

    const res = await page.request.get('./manifest.json');
    expect(res.status()).toBe(200);
    const manifest = (await res.json()) as {
      name?: string;
      start_url?: string;
      display?: string;
      icons?: Array<{ src: string; sizes?: string; type?: string }>;
    };
    expect(manifest.name).toBeTruthy();
    expect(manifest.start_url).toBeTruthy();
    expect(manifest.start_url?.startsWith('./')).toBe(true);
    expect(['standalone', 'fullscreen', 'minimal-ui']).toContain(manifest.display);
    expect(Array.isArray(manifest.icons) && manifest.icons.length > 0).toBe(true);
    guard.assertClean();
  });

  test('T1-40: PWA sw.js and all manifest icon assets resolve HTTP 200 with non-zero payload bytes', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');

    const swRes = await page.request.get('./sw.js');
    expect(swRes.status()).toBe(200);
    const swText = await swRes.text();
    expect(swText.length).toBeGreaterThan(50);

    const manifestRes = await page.request.get('./manifest.json');
    const manifest = (await manifestRes.json()) as { icons: Array<{ src: string }> };
    for (const icon of manifest.icons) {
      const iconPath = icon.src.startsWith('./') ? icon.src : `./${icon.src.replace(/^\/+/, '')}`;
      const iconRes = await page.request.get(iconPath);
      expect(iconRes.status(), `Expected HTTP 200 for icon ${iconPath}`).toBe(200);
      const body = await iconRes.body();
      expect(body.byteLength).toBeGreaterThan(0);
    }
    guard.assertClean();
  });

  test('T1-41: Compliance links (Privacy & Support) resolve HTTP 200 with readable legal/support HTML', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');

    const links = await discoverComplianceLinks(page);
    const privacyTarget = links.privacyHref || './privacy.html';
    const supportTarget = links.supportHref || './support.html';

    const privacyUrl = new URL(privacyTarget, page.url()).toString();
    const supportUrl = new URL(supportTarget, page.url()).toString();

    const privacyRes = await page.request.get(privacyUrl);
    expect(privacyRes.status()).toBe(200);
    const privacyBody = await privacyRes.text();
    expect(privacyBody).toMatch(/privacy/i);

    const supportRes = await page.request.get(supportUrl);
    expect(supportRes.status()).toBe(200);
    const supportBody = await supportRes.text();
    expect(supportBody).toMatch(/support|help|contact/i);
    guard.assertClean();
  });

  test('T1-42: Semantic content shell (How-to-Play / Daily Leaderboard / Changelog) renders cleanly with zero errors', async ({ page }) => {
    const guard = attachErrorGuard(page);
    await page.goto('./');

    const pageText = await page.evaluate(() => document.body.innerText || document.body.textContent || '');
    expect(pageText).toMatch(/how to play|controls|snap-dash|daily|leaderboard|changelog/i);

    const hasSemanticLandmarks = await page.evaluate(() => {
      return Boolean(
        document.querySelector('main, section, article, footer, nav, details, [role="main"]')
      );
    });
    expect(hasSemanticLandmarks).toBe(true);
    guard.assertClean();
  });
});
