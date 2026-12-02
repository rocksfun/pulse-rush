import type { EntitlementState, SkuDefinition, SkuId } from './types.ts';

export const TEST_IDS = {
  // Root / Viewport
  gameRoot: 'game-root',
  gameCanvas: 'game-canvas',

  // HUD
  hudScore: 'hud-score',
  hudCombo: 'hud-combo',
  hudRivalDelta: 'hud-rival-delta',
  hudTokens: 'hud-tokens',

  // Menu / Mode Controls
  btnPlay: 'btn-play',
  btnDaily: 'btn-daily',
  btnShop: 'btn-shop',
  btnRivals: 'btn-rivals',
  rivalBanner: 'rival-banner',

  // Revive Offer Overlay
  reviveModal: 'revive-modal',
  btnReviveAd: 'btn-revive-ad',
  btnReviveToken: 'btn-revive-token',
  btnReviveSkip: 'btn-revive-skip',

  // Game Over Overlay
  gameoverModal: 'gameover-modal',
  finalScore: 'final-score',
  btnRetry: 'btn-retry',
  btnShareChallenge: 'btn-share-challenge',
  btnShareCard: 'btn-share-card',
  emojiPreview: 'emoji-preview',

  // Shop & Sandbox Monetization
  shopModal: 'shop-modal',
  skuAdFreePass: 'sku-ad_free_pass',
  skuRivalProBundle: 'sku-rival_pro_bundle',
  skuSeasonPass: 'sku-season_pass',
  skuReviveTokens15: 'sku-revive_tokens_15',
  btnCloseShop: 'btn-close-shop',
  adOverlay: 'ad-overlay',
  adCountdown: 'ad-countdown',
  btnAdClaim: 'btn-ad-claim',
  checkoutModal: 'checkout-modal',
  btnCheckoutConfirm: 'btn-checkout-confirm',
  btnCheckoutCancel: 'btn-checkout-cancel',
  checkoutStatus: 'checkout-status',
} as const;

export type TestIdKey = keyof typeof TEST_IDS;
export type TestIdValue = (typeof TEST_IDS)[TestIdKey];

export const SELECTORS: Record<TestIdKey, string> = {
  gameRoot: `[data-testid="${TEST_IDS.gameRoot}"]`,
  gameCanvas: `[data-testid="${TEST_IDS.gameCanvas}"]`,
  hudScore: `[data-testid="${TEST_IDS.hudScore}"]`,
  hudCombo: `[data-testid="${TEST_IDS.hudCombo}"]`,
  hudRivalDelta: `[data-testid="${TEST_IDS.hudRivalDelta}"]`,
  hudTokens: `[data-testid="${TEST_IDS.hudTokens}"]`,
  btnPlay: `[data-testid="${TEST_IDS.btnPlay}"]`,
  btnDaily: `[data-testid="${TEST_IDS.btnDaily}"]`,
  btnShop: `[data-testid="${TEST_IDS.btnShop}"]`,
  btnRivals: `[data-testid="${TEST_IDS.btnRivals}"]`,
  rivalBanner: `[data-testid="${TEST_IDS.rivalBanner}"]`,
  reviveModal: `[data-testid="${TEST_IDS.reviveModal}"]`,
  btnReviveAd: `[data-testid="${TEST_IDS.btnReviveAd}"]`,
  btnReviveToken: `[data-testid="${TEST_IDS.btnReviveToken}"]`,
  btnReviveSkip: `[data-testid="${TEST_IDS.btnReviveSkip}"]`,
  gameoverModal: `[data-testid="${TEST_IDS.gameoverModal}"]`,
  finalScore: `[data-testid="${TEST_IDS.finalScore}"]`,
  btnRetry: `[data-testid="${TEST_IDS.btnRetry}"]`,
  btnShareChallenge: `[data-testid="${TEST_IDS.btnShareChallenge}"]`,
  btnShareCard: `[data-testid="${TEST_IDS.btnShareCard}"]`,
  emojiPreview: `[data-testid="${TEST_IDS.emojiPreview}"]`,
  shopModal: `[data-testid="${TEST_IDS.shopModal}"]`,
  skuAdFreePass: `[data-testid="${TEST_IDS.skuAdFreePass}"]`,
  skuRivalProBundle: `[data-testid="${TEST_IDS.skuRivalProBundle}"]`,
  skuSeasonPass: `[data-testid="${TEST_IDS.skuSeasonPass}"]`,
  skuReviveTokens15: `[data-testid="${TEST_IDS.skuReviveTokens15}"]`,
  btnCloseShop: `[data-testid="${TEST_IDS.btnCloseShop}"]`,
  adOverlay: `[data-testid="${TEST_IDS.adOverlay}"]`,
  adCountdown: `[data-testid="${TEST_IDS.adCountdown}"]`,
  btnAdClaim: `[data-testid="${TEST_IDS.btnAdClaim}"]`,
  checkoutModal: `[data-testid="${TEST_IDS.checkoutModal}"]`,
  btnCheckoutConfirm: `[data-testid="${TEST_IDS.btnCheckoutConfirm}"]`,
  btnCheckoutCancel: `[data-testid="${TEST_IDS.btnCheckoutCancel}"]`,
  checkoutStatus: `[data-testid="${TEST_IDS.checkoutStatus}"]`,
};

export const SKU_TEST_IDS: Record<SkuId, string> = {
  ad_free_pass: TEST_IDS.skuAdFreePass,
  rival_pro_bundle: TEST_IDS.skuRivalProBundle,
  season_pass: TEST_IDS.skuSeasonPass,
  revive_tokens_15: TEST_IDS.skuReviveTokens15,
};

export const SKU_CATALOG: readonly SkuDefinition[] = [
  {
    id: 'ad_free_pass',
    name: 'Ad-Free Pass',
    priceUsd: 4.99,
    priceLabel: '$4.99',
    description: 'Remove post-run interstitial ads permanently.',
  },
  {
    id: 'rival_pro_bundle',
    name: 'Rival Pro Bundle',
    priceUsd: 7.99,
    priceLabel: '$7.99',
    description: 'Ad-Free + Rival Pro badge + Pro Ghost trail skin.',
  },
  {
    id: 'season_pass',
    name: 'Season Pass',
    priceUsd: 9.99,
    priceLabel: '$9.99',
    description: 'Ad-Free + Season Pass badge + Neon Prism trail skin.',
  },
  {
    id: 'revive_tokens_15',
    name: 'Revive Tokens (15x)',
    priceUsd: 4.99,
    priceLabel: '$4.99',
    description: '15 instant second-chance revives with zero ad wait.',
  },
] as const;

export const DEFAULT_ENTITLEMENT_STATE: EntitlementState = {
  adFree: false,
  rivalPro: false,
  seasonPass: false,
  reviveTokens: 0,
  unlockedSkins: ['pulse-cyan'],
  activeSkin: 'pulse-cyan',
  signature: 'unsigned-sandbox',
};
