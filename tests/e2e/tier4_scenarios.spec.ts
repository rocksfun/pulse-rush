import { expect, test } from '@playwright/test';
import {
  decodeDuelParam,
  extractDuelParamFromText,
  extractDuelUrlFromText,
  MALFORMED_DUEL_PARAMS,
} from './helpers/duelPayload';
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
  discoverComplianceLinks,
  getDoubleDailyButton,
  getRivalLedgerDialog,
  getSendRevengeButton,
  TEST_IDS,
} from './helpers/selectors';
import {
  assertMenuVisible,
  attachErrorGuard,
  disableNavigatorShare,
  grantClipboardPermissions,
  hasEntitlementFlagInStorage,
  instrumentNavigatorShare,
  readClipboardText,
  verifyPngBuffer9By16,
  withSandboxQuery,
} from './helpers/shareAndStorage';

test.describe('Tier 4 — Realistic End-to-End User Scenarios (5 journeys)', () => {
  test('T4-01: Viral Challenger Journey (Player A share -> Player B duel -> Ad Revive -> Rival Ledger -> Send Revenge)', async ({
    browser,
  }) => {
    // Player A context
    const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await grantClipboardPermissions(ctxA);
    const pageA = await ctxA.newPage();
    const guardA = attachErrorGuard(pageA);

    await pageA.goto(withSandboxQuery());
    await startRunFromMenu(pageA, 'classic');
    await playForPositiveScore(pageA, 2);
    await finishRunToGameOver(pageA, { dismissInterstitial: true });

    await tapControl(byTestId(pageA, TEST_IDS.btnShareChallenge));
    const shareText = await readClipboardText(pageA);
    const duelParam = extractDuelParamFromText(shareText);
    expect(duelParam).not.toBeNull();
    const decoded = decodeDuelParam(duelParam!);
    expect(decoded.v).toBe(1);

    const extractedUrl = extractDuelUrlFromText(shareText);
    const playerBTarget = extractedUrl
      ? (() => {
          const u = new URL(extractedUrl);
          u.searchParams.set('monetization', 'sandbox');
          return u.toString();
        })()
      : withSandboxQuery({ duel: duelParam! });

    guardA.assertClean();
    await ctxA.close();

    // Player B fresh context
    const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await grantClipboardPermissions(ctxB);
    const pageB = await ctxB.newPage();
    const guardB = attachErrorGuard(pageB);

    await pageB.goto(playerBTarget);
    const banner = byTestId(pageB, TEST_IDS.rivalBanner);
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(new RegExp(decoded.rivalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));

    await startRunFromMenu(pageB, 'classic');
    await expect(byTestId(pageB, TEST_IDS.hudRivalDelta)).toBeVisible();

    const firstStop = await playUntilRunStops(pageB);
    expect(firstStop).toBe('REVIVE_OFFER');
    await tapControl(byTestId(pageB, TEST_IDS.btnReviveAd));
    await completeSandboxAd(pageB);

    const secondStop = await playUntilRunStops(pageB);
    expect(secondStop).toBe('GAME_OVER');
    if (await byTestId(pageB, TEST_IDS.adOverlay).isVisible().catch(() => false)) {
      await completeSandboxAd(pageB);
    }
    await expect(byTestId(pageB, TEST_IDS.gameoverModal)).toBeVisible();

    await pageB.reload();
    await tapControl(byTestId(pageB, TEST_IDS.btnRivals));
    const ledger = getRivalLedgerDialog(pageB);
    await expect(ledger).toBeVisible();
    await expect(ledger).toContainText(new RegExp(decoded.rivalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));

    await tapControl(getSendRevengeButton(pageB));
    const revengeText = await readClipboardText(pageB);
    expect(extractDuelParamFromText(revengeText)).not.toBeNull();

    guardB.assertClean();
    await ctxB.close();
  });

  test('T4-02: Daily Grinder & Ad-Free Conversion (3 runs interstitial -> buy Ad-Free -> reload -> 3 waived runs + Double Daily + PNG Card)', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);
    await instrumentNavigatorShare(page);
    await page.goto(withSandboxQuery({ mode: 'daily' }));
    await startRunFromMenu(page, 'daily');

    // Runs 1 & 2: no interstitial; Run 3: interstitial fires
    await finishRunToGameOver(page, { dismissInterstitial: false });
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    await retryFromGameOver(page);

    await finishRunToGameOver(page, { dismissInterstitial: false });
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
    await retryFromGameOver(page);

    await playUntilRunStops(page);
    if (await byTestId(page, TEST_IDS.reviveModal).isVisible().catch(() => false)) {
      await tapControl(byTestId(page, TEST_IDS.btnReviveSkip));
    }
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeVisible({ timeout: 5_000 });
    await completeSandboxAd(page);
    await expect(byTestId(page, TEST_IDS.gameoverModal)).toBeVisible();

    // Purchase Ad-Free Pass and reload
    await page.goto(withSandboxQuery({ mode: 'daily' }));
    await performSandboxCheckout(page, 'ad_free_pass', 'confirm', { closeShopAfter: true });
    await page.reload();

    // 3 more Daily runs with zero interstitials
    await startRunFromMenu(page, 'daily');
    for (let run = 1; run <= 3; run++) {
      if (run === 3) {
        await playForPositiveScore(page, 3);
      }
      await finishRunToGameOver(page, { dismissInterstitial: false });
      await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();
      if (run < 3) {
        await retryFromGameOver(page);
      }
    }

    // Claim Double Daily & dispatch 9:16 PNG Share Card
    const preDoubleScore = parseNumericText(await byTestId(page, TEST_IDS.finalScore).textContent());
    expect(preDoubleScore).toBeGreaterThan(0);
    await tapControl(getDoubleDailyButton(page));
    await completeSandboxAd(page);
    expect(parseNumericText(await byTestId(page, TEST_IDS.finalScore).textContent())).toBeGreaterThanOrEqual(
      preDoubleScore * 2
    );

    await tapControl(byTestId(page, TEST_IDS.btnShareCard));
    await page.waitForTimeout(300);
    const shareCall = await page.evaluate(
      () => (window as unknown as { __lastShareCall?: { fileCount: number; fileType: string; fileSize: number } }).__lastShareCall
    );
    expect(shareCall?.fileCount).toBe(1);
    expect(shareCall?.fileType).toBe('image/png');
    expect(shareCall?.fileSize).toBeGreaterThan(2048);
    guard.assertClean();
  });

  test('T4-03: Token Reviver & Rival Pro Session (buy tokens + Rival Pro -> token revive -> 1x/run cap -> <0.2s retry -> reload persistence)', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());

    await performSandboxCheckout(page, 'revive_tokens_15', 'confirm');
    await performSandboxCheckout(page, 'rival_pro_bundle', 'confirm', { closeShopAfter: true });
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(15);

    await startRunFromMenu(page, 'classic');
    const firstStop = await playUntilRunStops(page);
    expect(firstStop).toBe('REVIVE_OFFER');
    await tapControl(byTestId(page, TEST_IDS.btnReviveToken));
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(14);

    // Second miss must enforce 1x/run cap -> direct GAME_OVER (no interstitial because rival_pro_bundle grants adFree)
    const secondStop = await playUntilRunStops(page);
    expect(secondStop).toBe('GAME_OVER');
    await expect(byTestId(page, TEST_IDS.reviveModal)).toBeHidden();
    await expect(byTestId(page, TEST_IDS.adOverlay)).toBeHidden();

    const { domTransitionMs } = await measureInstantRetryMs(page);
    expect(domTransitionMs).toBeLessThan(200);

    await page.reload();
    expect(parseNumericText(await byTestId(page, TEST_IDS.hudTokens).textContent())).toBe(14);
    expect(await hasEntitlementFlagInStorage(page, 'rivalPro')).toBe(true);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(true);
    guard.assertClean();
  });

  test('T4-04: PWA Offline Commuter & Compliance Audit (manifest/SW/icons/Privacy/Support HTTP 200 -> offline reload -> full run & retry)', async ({
    page,
    context,
  }) => {
    const guard = attachErrorGuard(page);
    await page.goto(withSandboxQuery());
    await assertMenuVisible(page);

    const manifestRes = await page.request.get('./manifest.json');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as { icons: Array<{ src: string }> };
    expect(manifest.icons.length).toBeGreaterThan(0);

    const swRes = await page.request.get('./sw.js');
    expect(swRes.status()).toBe(200);

    for (const icon of manifest.icons) {
      const iconPath = icon.src.startsWith('./') ? icon.src : `./${icon.src.replace(/^\/+/, '')}`;
      const iconRes = await page.request.get(iconPath);
      expect(iconRes.status()).toBe(200);
    }

    const links = await discoverComplianceLinks(page);
    const privacyUrl = new URL(links.privacyHref || './privacy.html', page.url()).toString();
    const supportUrl = new URL(links.supportHref || './support.html', page.url()).toString();
    expect((await page.request.get(privacyUrl)).status()).toBe(200);
    expect((await page.request.get(supportUrl)).status()).toBe(200);

    // Wait for SW ready, go offline, reload and play a full run + restart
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
    await finishRunToGameOver(page, { dismissInterstitial: true });
    await retryFromGameOver(page);
    await assertCanvasLiveness(page, 250);
    await context.setOffline(false);

    guard.assertClean({ allowConsoleNetworkErrors: true });
  });

  test('T4-05: Corrupt Link & Aborted Checkout Recovery (malformed ?duel= -> play -> cancel Season Pass -> confirm -> PNG download fallback)', async ({
    page,
  }) => {
    const guard = attachErrorGuard(page);
    await disableNavigatorShare(page);

    // Land on corrupt duel link -> recover cleanly to MENU
    await page.goto(withSandboxQuery({ duel: MALFORMED_DUEL_PARAMS.invalidBase64 }));
    await assertMenuVisible(page);
    await expect(byTestId(page, TEST_IDS.rivalBanner)).toBeHidden();

    // Open Shop, abort Season Pass checkout, verify 0 entitlement
    await openShop(page);
    await performSandboxCheckout(page, 'season_pass', 'cancel', { closeShopAfter: true });
    expect(await hasEntitlementFlagInStorage(page, 'seasonPass')).toBe(false);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(false);

    // Retry Season Pass checkout and confirm
    const confirmStatus = await performSandboxCheckout(page, 'season_pass', 'confirm', { closeShopAfter: true });
    expect(confirmStatus).toMatch(/success|complete|unlocked|active|confirmed/i);
    expect(await hasEntitlementFlagInStorage(page, 'seasonPass')).toBe(true);
    expect(await hasEntitlementFlagInStorage(page, 'adFree')).toBe(true);

    // Play a run to GAME_OVER and verify PNG download fallback without navigator.share
    await startRunFromMenu(page, 'classic');
    await finishRunToGameOver(page, { dismissInterstitial: false });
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
});
