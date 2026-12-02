import { expect, test, type Page } from '@playwright/test';
import { SELECTORS } from '../../src/contracts/index.ts';
import { decodeDuelPayload } from '../../src/prng/index.ts';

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
    if (req.url().includes('/api/')) {
      apiRequests.push(req.url());
    }
  });
  return { errors, apiRequests };
}

async function finishRunViaSkip(page: Page): Promise<void> {
  await expect(page.locator(SELECTORS.reviveModal)).toBeVisible({ timeout: 10_000 });
  await page.locator(SELECTORS.btnReviveSkip).tap();
}

async function completeSandboxAd(page: Page): Promise<void> {
  await expect(page.locator(SELECTORS.adOverlay)).toBeVisible({ timeout: 5_000 });
  await expect(page.locator(SELECTORS.btnAdClaim)).toBeDisabled();
  await expect(page.locator(SELECTORS.btnAdClaim)).toBeEnabled({ timeout: 6_500 });
  await page.locator(SELECTORS.btnAdClaim).tap();
  await expect(page.locator(SELECTORS.adOverlay)).toBeHidden({ timeout: 5_000 });
}

test.describe('PULSE RUSH M4 Autonomous Monetization & Telemetry', () => {
  test('enforces 3-run interstitial cooldown, hides gameover-modal during ad, and waives after ad_free_pass', async ({
    page,
  }) => {
    const { errors, apiRequests } = attachGuards(page);
    await page.goto('/?monetization=sandbox');

    // Run 1 & Run 2 -> no interstitial
    await page.locator(SELECTORS.btnPlay).tap();
    await finishRunViaSkip(page);
    await expect(page.locator(SELECTORS.adOverlay)).toBeHidden();
    await expect(page.locator(SELECTORS.gameoverModal)).toBeVisible();
    await page.locator(SELECTORS.btnRetry).tap();

    await finishRunViaSkip(page);
    await expect(page.locator(SELECTORS.adOverlay)).toBeHidden();
    await expect(page.locator(SELECTORS.gameoverModal)).toBeVisible();
    await page.locator(SELECTORS.btnRetry).tap();

    // Run 3 -> interstitial triggers and hides gameoverModal until claimed
    await finishRunViaSkip(page);
    await expect(page.locator(SELECTORS.adOverlay)).toBeVisible({ timeout: 5_000 });
    await expect(page.locator(SELECTORS.gameoverModal)).toBeHidden();
    await completeSandboxAd(page);
    await expect(page.locator(SELECTORS.gameoverModal)).toBeVisible();

    // Return to Menu, purchase ad_free_pass, verify 3 more runs waive interstitial
    await page.getByRole('button', { name: 'MAIN MENU' }).tap();
    await page.locator(SELECTORS.btnShop).tap();
    await page.locator(SELECTORS.skuAdFreePass).tap();
    await page.locator(SELECTORS.btnCheckoutConfirm).tap();
    await expect(page.locator(SELECTORS.checkoutModal)).toBeHidden();
    await page.locator(SELECTORS.btnCloseShop).tap();

    await page.locator(SELECTORS.btnPlay).tap();
    for (let r = 1; r <= 3; r += 1) {
      await finishRunViaSkip(page);
      await expect(page.locator(SELECTORS.adOverlay)).toBeHidden();
      await expect(page.locator(SELECTORS.gameoverModal)).toBeVisible();
      if (r < 3) {
        await page.locator(SELECTORS.btnRetry).tap();
      }
    }

    expect(apiRequests).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('applies rival_pro_bundle with +0 tokens, handles cancel status, and allows idempotent re-purchase', async ({
    page,
  }) => {
    const { errors } = attachGuards(page);
    await page.goto('/?monetization=sandbox');

    await page.locator(SELECTORS.btnShop).tap();

    // Cancel checkout -> status reflects cancellation and 0 tokens granted
    await page.locator(SELECTORS.skuReviveTokens15).tap();
    await page.locator(SELECTORS.btnCheckoutCancel).tap();
    await expect(page.locator(SELECTORS.checkoutModal)).toBeHidden();
    await expect(page.locator(SELECTORS.checkoutStatus)).toHaveText(/cancel/i);
    await expect(page.locator(SELECTORS.hudTokens)).toContainText('0');

    // Confirm revive_tokens_15 -> 15 tokens & status matches contract regex
    await page.locator(SELECTORS.skuReviveTokens15).tap();
    await page.locator(SELECTORS.btnCheckoutConfirm).tap();
    await expect(page.locator(SELECTORS.checkoutStatus)).toHaveText(
      /success|complete|unlocked|active|confirmed/i
    );
    await expect(page.locator(SELECTORS.checkoutModal)).toBeHidden();
    await expect(page.locator(SELECTORS.hudTokens)).toContainText('15');

    // Confirm rival_pro_bundle -> STILL 15 tokens (+0 tokens!)
    await page.locator(SELECTORS.skuRivalProBundle).tap();
    await page.locator(SELECTORS.btnCheckoutConfirm).tap();
    await expect(page.locator(SELECTORS.checkoutModal)).toBeHidden();
    await expect(page.locator(SELECTORS.hudTokens)).toContainText('15');
    await expect(page.locator(SELECTORS.skuRivalProBundle)).toContainText('OWNED');

    // Repeat purchase stays clickable and idempotent
    await page.locator(SELECTORS.skuRivalProBundle).tap();
    await expect(page.locator(SELECTORS.checkoutModal)).toBeVisible();
    await page.locator(SELECTORS.btnCheckoutConfirm).tap();
    await expect(page.locator(SELECTORS.checkoutModal)).toBeHidden();
    await expect(page.locator(SELECTORS.hudTokens)).toContainText('15');

    expect(errors).toEqual([]);
  });

  test('rejects tampered localStorage entitlement signature and purges forged entry on reload', async ({
    page,
  }) => {
    const { errors } = attachGuards(page);
    await page.goto('/?monetization=sandbox');

    await page.locator(SELECTORS.btnShop).tap();
    await page.locator(SELECTORS.skuReviveTokens15).tap();
    await page.locator(SELECTORS.btnCheckoutConfirm).tap();
    await expect(page.locator(SELECTORS.checkoutModal)).toBeHidden();
    await expect(page.locator(SELECTORS.hudTokens)).toContainText('15');

    await page.evaluate(() => {
      const raw = window.localStorage.getItem('pulse_rush_entitlements_v1');
      const parsed = JSON.parse(raw!) as Record<string, unknown>;
      parsed.adFree = true;
      parsed.rivalPro = true;
      parsed.reviveTokens = 999;
      parsed.signature = 'forged-invalid-signature-0000';
      window.localStorage.setItem(
        'pulse_rush_entitlements_v1',
        JSON.stringify(parsed)
      );
    });

    await page.reload();
    await expect(page.locator(SELECTORS.hudTokens)).toContainText('0');

    const storageDump = await page.evaluate(() =>
      JSON.stringify(window.localStorage)
    );
    expect(storageDump).not.toContain('forged-invalid-signature-0000');
    expect(errors).toEqual([]);
  });

  test('supports 1x Double Daily rewarded ad, updates shared ?duel= score, and fits 320x568 without overflow', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { errors } = attachGuards(page);

    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/?mode=daily&monetization=sandbox');

    // Check Shop & Checkout overflow at 320x568
    await page.locator(SELECTORS.btnShop).tap();
    let overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(overflow.scrollW).toBeLessThanOrEqual(overflow.innerW);
    await page.locator(SELECTORS.btnCloseShop).tap();

    // Play Daily run with positive score
    await page.locator(SELECTORS.btnPlay).tap();
    await page.locator(SELECTORS.gameCanvas).tap();
    await expect(page.locator(SELECTORS.hudScore)).not.toHaveText('0', {
      timeout: 4000,
    });
    await finishRunViaSkip(page);
    await expect(page.locator(SELECTORS.gameoverModal)).toBeVisible();

    const baseText = (await page.locator(SELECTORS.finalScore).textContent()) ?? '0';
    const baseScore = Number.parseInt(baseText.replace(/,/g, ''), 10);
    expect(baseScore).toBeGreaterThan(0);

    const doubleBtn = page.getByRole('button', {
      name: /double.*daily|2x.*daily|double.*points|2x/i,
    });
    await expect(doubleBtn).toBeVisible();

    overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(overflow.scrollW).toBeLessThanOrEqual(overflow.innerW);

    await doubleBtn.tap();
    await completeSandboxAd(page);

    const doubledText =
      (await page.locator(SELECTORS.finalScore).textContent()) ?? '0';
    const doubledScore = Number.parseInt(doubledText.replace(/,/g, ''), 10);
    expect(doubledScore).toBe(baseScore * 2);
    await expect(doubleBtn).toBeDisabled();

    // Share Challenge exports doubled score
    await page.locator(SELECTORS.btnShareChallenge).tap();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const match = /[?&]duel=([A-Za-z0-9_-]+)/.exec(copied);
    expect(match).not.toBeNull();
    const decoded = decodeDuelPayload(match![1]!);
    expect(decoded?.rivalScore).toBe(doubledScore);

    expect(errors).toEqual([]);
  });
});
