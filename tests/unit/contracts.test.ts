import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ENTITLEMENT_STATE,
  SELECTORS,
  SKU_CATALOG,
  SKU_TEST_IDS,
  TEST_IDS,
} from '../../src/contracts/index.ts';

const REQUIRED_TEST_IDS = [
  'game-root',
  'game-canvas',
  'hud-score',
  'hud-combo',
  'hud-rival-delta',
  'hud-tokens',
  'btn-play',
  'btn-daily',
  'btn-shop',
  'btn-rivals',
  'rival-banner',
  'revive-modal',
  'btn-revive-ad',
  'btn-revive-token',
  'btn-revive-skip',
  'gameover-modal',
  'final-score',
  'btn-retry',
  'btn-share-challenge',
  'btn-share-card',
  'emoji-preview',
  'shop-modal',
  'sku-ad_free_pass',
  'sku-rival_pro_bundle',
  'sku-season_pass',
  'sku-revive_tokens_15',
  'btn-close-shop',
  'ad-overlay',
  'ad-countdown',
  'btn-ad-claim',
  'checkout-modal',
  'btn-checkout-confirm',
  'btn-checkout-cancel',
  'checkout-status',
] as const;

describe('contracts', () => {
  it('defines all 34 canonical data-testid values and selectors', () => {
    const testIdValues = Object.values(TEST_IDS);
    expect(testIdValues).toHaveLength(34);
    expect(new Set(testIdValues).size).toBe(34);

    for (const id of REQUIRED_TEST_IDS) {
      expect(testIdValues).toContain(id);
    }

    for (const [key, val] of Object.entries(TEST_IDS)) {
      const selector = SELECTORS[key as keyof typeof TEST_IDS];
      expect(selector).toBe(`[data-testid="${val}"]`);
    }
  });

  it('exposes the 4 canonical SKUs with >= $4.99 floor', () => {
    expect(SKU_CATALOG).toHaveLength(4);
    const ids = SKU_CATALOG.map((s) => s.id);
    expect(ids).toEqual([
      'ad_free_pass',
      'rival_pro_bundle',
      'season_pass',
      'revive_tokens_15',
    ]);

    for (const sku of SKU_CATALOG) {
      expect(sku.priceUsd).toBeGreaterThanOrEqual(4.99);
      expect(SKU_TEST_IDS[sku.id]).toBe(`sku-${sku.id}`);
    }
  });

  it('provides a valid default entitlement state', () => {
    expect(DEFAULT_ENTITLEMENT_STATE.adFree).toBe(false);
    expect(DEFAULT_ENTITLEMENT_STATE.reviveTokens).toBe(0);
    expect(DEFAULT_ENTITLEMENT_STATE.unlockedSkins.length).toBeGreaterThan(0);
  });
});
