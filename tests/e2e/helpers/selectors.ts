import type { Locator, Page } from '@playwright/test';

/**
 * Canonical 34 DOM data-testid contracts defined in PROJECT.md § Interface Contracts.
 * Strictly opaque-box: zero imports from src/.
 */
export const TEST_IDS = {
  // Root / Viewport (2)
  gameRoot: 'game-root',
  gameCanvas: 'game-canvas',

  // HUD (4)
  hudScore: 'hud-score',
  hudCombo: 'hud-combo',
  hudRivalDelta: 'hud-rival-delta',
  hudTokens: 'hud-tokens',

  // Menu / Mode Controls (5)
  btnPlay: 'btn-play',
  btnDaily: 'btn-daily',
  btnShop: 'btn-shop',
  btnRivals: 'btn-rivals',
  rivalBanner: 'rival-banner',

  // Revive Offer Overlay (4)
  reviveModal: 'revive-modal',
  btnReviveAd: 'btn-revive-ad',
  btnReviveToken: 'btn-revive-token',
  btnReviveSkip: 'btn-revive-skip',

  // Game Over Overlay (6)
  gameoverModal: 'gameover-modal',
  finalScore: 'final-score',
  btnRetry: 'btn-retry',
  btnShareChallenge: 'btn-share-challenge',
  btnShareCard: 'btn-share-card',
  emojiPreview: 'emoji-preview',

  // Shop & SKUs (6)
  shopModal: 'shop-modal',
  skuAdFreePass: 'sku-ad_free_pass',
  skuRivalProBundle: 'sku-rival_pro_bundle',
  skuSeasonPass: 'sku-season_pass',
  skuReviveTokens15: 'sku-revive_tokens_15',
  btnCloseShop: 'btn-close-shop',

  // Sandbox Ad Overlay (3)
  adOverlay: 'ad-overlay',
  adCountdown: 'ad-countdown',
  btnAdClaim: 'btn-ad-claim',

  // Sandbox Checkout Modal (4)
  checkoutModal: 'checkout-modal',
  btnCheckoutConfirm: 'btn-checkout-confirm',
  btnCheckoutCancel: 'btn-checkout-cancel',
  checkoutStatus: 'checkout-status',
} as const;

export type CanonicalSkuId =
  | 'ad_free_pass'
  | 'rival_pro_bundle'
  | 'season_pass'
  | 'revive_tokens_15';

export function byTestId(page: Page, id: string): Locator {
  return page.getByTestId(id);
}

export function skuLocator(page: Page, skuId: CanonicalSkuId): Locator {
  return page.getByTestId(`sku-${skuId}`);
}

/**
 * Semantic ARIA/text helpers for surfaces outside the 34 canonical testids.
 */
export function getRivalLedgerDialog(page: Page): Locator {
  return page
    .getByRole('dialog')
    .filter({ hasText: /rival|head-to-head|ledger|revenge|record|no rivals/i })
    .first();
}

export function getSendRevengeButton(page: Page): Locator {
  return page.getByRole('button', { name: /send revenge|revenge|rematch/i }).first();
}

export function getCloseModalButton(scope: Locator): Locator {
  return scope.getByRole('button', { name: /close|back|done|×|x/i }).first();
}

export function getDoubleDailyButton(page: Page): Locator {
  return page.getByRole('button', { name: /double.*daily|2x.*daily|double.*points|2x/i }).first();
}

export async function discoverComplianceLinks(page: Page): Promise<{
  privacyHref: string | null;
  supportHref: string | null;
}> {
  return page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll('a[href]')) as HTMLAnchorElement[];
    const privacy = anchors.find((a) => /privacy/i.test(a.textContent || '') || /privacy/i.test(a.getAttribute('href') || ''));
    const support = anchors.find((a) => /support|contact|help/i.test(a.textContent || '') || /support/i.test(a.getAttribute('href') || ''));
    return {
      privacyHref: privacy ? privacy.getAttribute('href') : null,
      supportHref: support ? support.getAttribute('href') : null,
    };
  });
}
