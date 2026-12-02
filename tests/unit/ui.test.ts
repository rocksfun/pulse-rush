// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENTITLEMENT_STATE, SELECTORS } from '../../src/contracts/index.ts';
import { encodeDuelPayload } from '../../src/prng/index.ts';
import { createGameApp } from '../../src/ui/gameUi.ts';

describe('gameUi modal guard and aria hygiene', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('guards btnCheckoutConfirm against rapid double-taps during purchaseSku and 150ms close delay', async () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);

    let resolvePurchase!: (val: {
      success: boolean;
      skuId: 'revive_tokens_15';
      entitlements: typeof DEFAULT_ENTITLEMENT_STATE;
      message: string;
    }) => void;
    const purchaseSpy = vi.fn(
      () =>
        new Promise<{
          success: boolean;
          skuId: 'revive_tokens_15';
          entitlements: typeof DEFAULT_ENTITLEMENT_STATE;
          message: string;
        }>((resolve) => {
          resolvePurchase = resolve;
        })
    );

    const app = createGameApp({
      root,
      monetizationHooks: {
        isSandbox: () => true,
        getEntitlements: () => DEFAULT_ENTITLEMENT_STATE,
        canOfferRewardedRevive: () => true,
        requestAd: async () => ({
          completed: true,
          placement: 'rewarded_revive',
          rewardGranted: true,
        }),
        consumeReviveToken: () => false,
        purchaseSku: purchaseSpy,
      },
    });

    const btnShop = root.querySelector<HTMLButtonElement>(SELECTORS.btnShop)!;
    const skuBtn = root.querySelector<HTMLButtonElement>(SELECTORS.skuReviveTokens15)!;
    const confirmBtn = root.querySelector<HTMLButtonElement>(SELECTORS.btnCheckoutConfirm)!;
    const checkoutModal = root.querySelector<HTMLElement>(SELECTORS.checkoutModal)!;

    btnShop.click();
    skuBtn.click();
    expect(checkoutModal.hidden).toBe(false);
    expect(confirmBtn.disabled).toBe(false);

    // Rapid double-click while purchaseSku is pending
    confirmBtn.click();
    confirmBtn.click();
    expect(confirmBtn.disabled).toBe(true);
    expect(purchaseSpy).toHaveBeenCalledTimes(1);

    // Resolve purchaseSku -> enters 150ms close timeout; button must stay disabled
    resolvePurchase({
      success: true,
      skuId: 'revive_tokens_15',
      entitlements: { ...DEFAULT_ENTITLEMENT_STATE, reviveTokens: 15 },
      message: 'Done',
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(confirmBtn.disabled).toBe(true);
    confirmBtn.click();
    expect(purchaseSpy).toHaveBeenCalledTimes(1);

    // Advance 150ms -> checkout modal closes and button resets
    vi.advanceTimersByTime(150);
    expect(checkoutModal.hidden).toBe(true);
    expect(confirmBtn.disabled).toBe(false);

    app.destroy();
  });

  it('keeps checkoutModal open, re-enables confirm, preserves error text, and omits success toast when purchaseSku returns failure', async () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);

    const purchaseSpy = vi.fn(async () => ({
      success: false,
      skuId: 'revive_tokens_15' as const,
      entitlements: DEFAULT_ENTITLEMENT_STATE,
      message: 'Payment declined',
    }));

    const app = createGameApp({
      root,
      monetizationHooks: {
        isSandbox: () => false,
        getEntitlements: () => DEFAULT_ENTITLEMENT_STATE,
        canOfferRewardedRevive: () => true,
        requestAd: async () => ({
          completed: true,
          placement: 'rewarded_revive',
          rewardGranted: true,
        }),
        consumeReviveToken: () => false,
        purchaseSku: purchaseSpy,
      },
    });

    const btnShop = root.querySelector<HTMLButtonElement>(SELECTORS.btnShop)!;
    const skuBtn = root.querySelector<HTMLButtonElement>(SELECTORS.skuReviveTokens15)!;
    const confirmBtn = root.querySelector<HTMLButtonElement>(SELECTORS.btnCheckoutConfirm)!;
    const checkoutModal = root.querySelector<HTMLElement>(SELECTORS.checkoutModal)!;
    const checkoutStatus = root.querySelector<HTMLElement>(SELECTORS.checkoutStatus)!;
    const toastEl = root.querySelector<HTMLElement>('.toast')!;

    btnShop.click();
    skuBtn.click();
    expect(checkoutModal.hidden).toBe(false);

    confirmBtn.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(purchaseSpy).toHaveBeenCalledTimes(1);
    expect(checkoutStatus.textContent).toBe('Payment declined');
    expect(checkoutModal.hidden).toBe(false);
    expect(confirmBtn.disabled).toBe(false);
    expect(toastEl.hidden).toBe(true);
    expect(toastEl.textContent).not.toContain('Purchase activated!');

    // Advancing past the 150ms timer must still keep the modal open and omit toast
    vi.advanceTimersByTime(300);
    expect(checkoutModal.hidden).toBe(false);
    expect(toastEl.hidden).toBe(true);
    expect(toastEl.textContent).not.toContain('Purchase activated!');

    app.destroy();
  });

  it('toggles aria-hidden on menuOverlay when modal overlays are open', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);

    const app = createGameApp({ root });
    const menuOverlay = root.querySelector<HTMLElement>('[aria-label="Main Menu"]')!;
    const btnShop = root.querySelector<HTMLButtonElement>(SELECTORS.btnShop)!;
    const btnCloseShop = root.querySelector<HTMLButtonElement>(SELECTORS.btnCloseShop)!;
    const btnRivals = root.querySelector<HTMLButtonElement>(SELECTORS.btnRivals)!;
    const rivalsClose = Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent === 'CLOSE' && b !== btnCloseShop
    )!;

    expect(menuOverlay.getAttribute('aria-hidden')).toBeNull();

    // Shop modal
    btnShop.click();
    expect(menuOverlay.getAttribute('aria-hidden')).toBe('true');
    btnCloseShop.click();
    expect(menuOverlay.getAttribute('aria-hidden')).toBeNull();

    // Rivals drawer
    btnRivals.click();
    expect(menuOverlay.getAttribute('aria-hidden')).toBe('true');
    rivalsClose.click();
    expect(menuOverlay.getAttribute('aria-hidden')).toBeNull();

    // Revive & GameOver state transitions
    app.engine.startRun('ui-aria-seed', 'classic');
    expect(menuOverlay.getAttribute('aria-hidden')).toBe('true');

    app.destroy();
  });

  it('shows non-blocking invalid duel notice, syncs external modal aria-hidden, and updates Rivals dialog', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);

    const app = createGameApp({
      root,
      search: '?duel=invalid_payload!!!',
    });

    const menuOverlay = root.querySelector<HTMLElement>('[aria-label="Main Menu"]')!;
    const rivalBanner = root.querySelector<HTMLElement>(SELECTORS.rivalBanner)!;
    const notice = root.querySelector<HTMLElement>('[role="status"]')!;
    const btnRivals = root.querySelector<HTMLButtonElement>(SELECTORS.btnRivals)!;
    const btnCloseShop = root.querySelector<HTMLButtonElement>(SELECTORS.btnCloseShop)!;

    expect(rivalBanner.hidden).toBe(true);
    expect(notice.hidden).toBe(false);

    // External modal coordinator sets aria-hidden on menuOverlay
    app.setExternalModalOpen('custom-shop', true);
    expect(menuOverlay.getAttribute('aria-hidden')).toBe('true');
    app.setExternalModalOpen('custom-shop', false);
    expect(menuOverlay.getAttribute('aria-hidden')).toBeNull();

    // Rivals modal uses role="dialog" and shows Daily & Rival Ledger
    btnRivals.click();
    const dialog = root.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.hidden).toBe(false);
    expect(dialog.textContent).toContain('DAILY #');
    expect(dialog.textContent).toContain('HEAD-TO-HEAD RIVALS');

    const closeBtn = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent === 'CLOSE' && b !== btnCloseShop
    )!;
    closeBtn.click();
    expect(dialog.hidden).toBe(true);

    // Starting a run hides the invalid duel notice
    app.engine.startRun('classic-1', 'classic');
    expect(notice.hidden).toBe(true);

    app.destroy();
  });

  it('initializes duel hud-rival-delta and clears ghost when switching to Daily mode', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);

    const encoded = encodeDuelPayload({
      v: 1,
      seed: 'duel-ui-seed',
      rivalName: 'Maya',
      rivalScore: 1200,
      checkpoints: [115, 115, 115],
    });

    const app = createGameApp({
      root,
      search: `?duel=${encoded}`,
    });

    const rivalBanner = root.querySelector<HTMLElement>(SELECTORS.rivalBanner)!;
    const hudRivalDelta = root.querySelector<HTMLElement>(SELECTORS.hudRivalDelta)!;
    const btnPlay = root.querySelector<HTMLButtonElement>(SELECTORS.btnPlay)!;
    const btnDaily = root.querySelector<HTMLButtonElement>(SELECTORS.btnDaily)!;

    expect(rivalBanner.hidden).toBe(false);
    expect(rivalBanner.textContent).toContain("Beat Maya's 1200!");
    expect(hudRivalDelta.hidden).toBe(false);
    expect(hudRivalDelta.textContent).toMatch(/[+-]?\d+/);

    btnPlay.click();
    expect(hudRivalDelta.hidden).toBe(false);
    expect(hudRivalDelta.textContent).toContain('+0');

    // Switching to Daily mode hides rival delta and clears ghost provider
    btnDaily.click();
    expect(hudRivalDelta.hidden).toBe(true);

    app.destroy();
  });

  it('immediately updates hud-tokens when btn-revive-token consumes a token in REVIVE_OFFER and guards non-revive states', () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);

    let tokens = 15;
    const consumeSpy = vi.fn(() => {
      if (tokens <= 0) return false;
      tokens -= 1;
      return true;
    });

    const app = createGameApp({
      root,
      monetizationHooks: {
        isSandbox: () => true,
        getEntitlements: () => ({
          ...DEFAULT_ENTITLEMENT_STATE,
          reviveTokens: tokens,
        }),
        canOfferRewardedRevive: () => true,
        requestAd: async () => ({
          completed: true,
          placement: 'rewarded_revive',
          rewardGranted: true,
        }),
        consumeReviveToken: consumeSpy,
      },
    });

    const hudTokens = root.querySelector<HTMLElement>(SELECTORS.hudTokens)!;
    const reviveModal = root.querySelector<HTMLElement>(SELECTORS.reviveModal)!;
    const btnReviveToken = root.querySelector<HTMLButtonElement>(SELECTORS.btnReviveToken)!;

    expect(hudTokens.textContent).toBe('⚡ 15');

    // Guard: clicking btn-revive-token outside REVIVE_OFFER (in MENU) must not consume a token
    btnReviveToken.click();
    expect(consumeSpy).not.toHaveBeenCalled();
    expect(hudTokens.textContent).toBe('⚡ 15');

    // Advance run until first missed gate triggers REVIVE_OFFER
    app.engine.startRun('ui-token-revive-seed', 'classic');
    for (let i = 0; i < 400 && app.engine.getState() !== 'REVIVE_OFFER'; i += 1) {
      vi.advanceTimersByTime(16);
    }
    expect(app.engine.getState()).toBe('REVIVE_OFFER');
    expect(reviveModal.hidden).toBe(false);
    expect(btnReviveToken.disabled).toBe(false);

    // Clicking btn-revive-token must consume 1 token, update hud-tokens immediately, and resume PLAYING
    btnReviveToken.click();
    expect(consumeSpy).toHaveBeenCalledTimes(1);
    expect(app.engine.getState()).toBe('PLAYING');
    expect(reviveModal.hidden).toBe(true);
    expect(hudTokens.textContent).toBe('⚡ 14');
    expect(btnReviveToken.textContent).toBe('USE REVIVE TOKEN (14)');

    app.destroy();
  });

  it('pre-renders share card on onRunEnd, reuses cache on btn-share-card, re-warms on btnDoubleDaily, and invalidates on onRunStart', async () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);

    const drawnTexts: string[] = [];
    const fillTextSpy = vi.fn((text: string) => {
      drawnTexts.push(text);
    });
    const fakeCtx = {
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arcTo: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      fillText: fillTextSpy,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      textAlign: 'center',
      textBaseline: 'middle',
      font: '',
    } as unknown as CanvasRenderingContext2D;

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (
        this: HTMLCanvasElement,
        contextId: string
      ) {
        if (contextId === '2d' && this.width === 540 && this.height === 960) {
          return fakeCtx;
        }
        return null;
      } as unknown as typeof HTMLCanvasElement.prototype.getContext);

    let encodeCount = 0;
    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation(function (
        this: HTMLCanvasElement,
        cb: BlobCallback,
        type?: string
      ) {
        encodeCount += 1;
        const marker = new TextEncoder().encode(`PNG#${encodeCount}`);
        cb(new Blob([marker], { type: type ?? 'image/png' }));
      });

    const shareSpy = vi.fn(async (_data?: ShareData) => {});
    Object.defineProperty(navigator, 'canShare', {
      value: () => true,
      configurable: true,
    });
    Object.defineProperty(navigator, 'share', {
      value: shareSpy,
      configurable: true,
    });

    const app = createGameApp({
      root,
      search: '?mode=daily',
      monetizationHooks: {
        isSandbox: () => true,
        getEntitlements: () => DEFAULT_ENTITLEMENT_STATE,
        canOfferRewardedRevive: () => false,
        shouldShowInterstitial: () => false,
        requestAd: async (placement) => ({
          completed: true,
          placement,
          rewardGranted: true,
        }),
        consumeReviveToken: () => false,
      },
    });

    const btnPlay = root.querySelector<HTMLButtonElement>(SELECTORS.btnPlay)!;
    const btnReviveSkip = root.querySelector<HTMLButtonElement>(SELECTORS.btnReviveSkip)!;
    const btnShareCard = root.querySelector<HTMLButtonElement>(SELECTORS.btnShareCard)!;
    const btnRetry = root.querySelector<HTMLButtonElement>(SELECTORS.btnRetry)!;
    const btnDoubleDaily = Array.from(root.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('2X DAILY POINTS')
    )!;

    // Run 1 -> GAME_OVER
    btnPlay.click();
    for (let i = 0; i < 400 && app.engine.getState() === 'PLAYING'; i += 1) {
      vi.advanceTimersByTime(16);
    }
    if (app.engine.getState() === 'REVIVE_OFFER') {
      btnReviveSkip.click();
    }
    expect(app.engine.getState()).toBe('GAME_OVER');

    // Warmed synchronously in onRunEnd with { alpha: false }
    expect(encodeCount).toBe(1);
    expect(getContextSpy).toHaveBeenCalledWith('2d', { alpha: false });

    // Clicking btn-share-card reuses the cached blob (no second encode)
    btnShareCard.click();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(encodeCount).toBe(1);
    expect(shareSpy).toHaveBeenCalledTimes(1);

    // Double Daily re-warms the cache for the doubled score
    btnDoubleDaily.click();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(encodeCount).toBe(2);

    btnShareCard.click();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(encodeCount).toBe(2);
    expect(shareSpy).toHaveBeenCalledTimes(2);
    const sharedArg = shareSpy.mock.calls[1]?.[0];
    expect(await sharedArg?.files?.[0]?.text()).toBe('PNG#2');

    // Retry triggers onRunStart (invalidating cache), next GAME_OVER warms a fresh blob
    btnRetry.click();
    for (let i = 0; i < 400 && app.engine.getState() === 'PLAYING'; i += 1) {
      vi.advanceTimersByTime(16);
    }
    if (app.engine.getState() === 'REVIVE_OFFER') {
      btnReviveSkip.click();
    }
    expect(app.engine.getState()).toBe('GAME_OVER');
    expect(encodeCount).toBe(3);

    toBlobSpy.mockRestore();
    app.destroy();
  });

  it('handles null 2D context in happy-dom during onRunEnd warm-up without unhandled rejections', async () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    const writeTextSpy = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextSpy },
      configurable: true,
    });

    try {
      const app = createGameApp({
        root,
        monetizationHooks: {
          isSandbox: () => true,
          getEntitlements: () => DEFAULT_ENTITLEMENT_STATE,
          canOfferRewardedRevive: () => false,
          shouldShowInterstitial: () => false,
          requestAd: async (placement) => ({
            completed: true,
            placement,
            rewardGranted: true,
          }),
          consumeReviveToken: () => false,
        },
      });

      const btnReviveSkip = root.querySelector<HTMLButtonElement>(SELECTORS.btnReviveSkip)!;
      const btnShareCard = root.querySelector<HTMLButtonElement>(SELECTORS.btnShareCard)!;
      const toastEl = root.querySelector<HTMLElement>('.toast')!;

      app.engine.startRun('happy-dom-null-ctx', 'classic');
      for (let i = 0; i < 400 && app.engine.getState() === 'PLAYING'; i += 1) {
        vi.advanceTimersByTime(16);
      }
      if (app.engine.getState() === 'REVIVE_OFFER') {
        btnReviveSkip.click();
      }
      expect(app.engine.getState()).toBe('GAME_OVER');

      // Flush microtasks from warmShareCardCache().catch(() => null)
      await Promise.resolve();
      await Promise.resolve();

      // Clicking btnShareCard falls back cleanly to clipboard copy
      btnShareCard.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(writeTextSpy).toHaveBeenCalledTimes(1);
      expect(toastEl.textContent).toBe('Score summary copied!');
      expect(unhandled).toEqual([]);

      app.destroy();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('resets HUD cleanly on MAIN MENU and keeps mode consistent after switching duel <-> daily (GAP-7)', () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);

    const encoded = encodeDuelPayload({
      v: 1,
      seed: 'duel-menu-reset-seed',
      rivalName: 'Maya',
      rivalScore: 1200,
      checkpoints: [115, 115, 115],
    });

    const app = createGameApp({
      root,
      search: `?duel=${encoded}`,
    });

    const hudScore = root.querySelector<HTMLElement>(SELECTORS.hudScore)!;
    const hudCombo = root.querySelector<HTMLElement>(SELECTORS.hudCombo)!;
    const hudRivalDelta = root.querySelector<HTMLElement>(SELECTORS.hudRivalDelta)!;
    const rivalBanner = root.querySelector<HTMLElement>(SELECTORS.rivalBanner)!;
    const btnPlay = root.querySelector<HTMLButtonElement>(SELECTORS.btnPlay)!;
    const btnDaily = root.querySelector<HTMLButtonElement>(SELECTORS.btnDaily)!;
    const btnReviveSkip = root.querySelector<HTMLButtonElement>(SELECTORS.btnReviveSkip)!;
    const btnBackMenu = Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent === 'MAIN MENU'
    )!;

    // Switch to Daily, run to GAME_OVER, return to MAIN MENU
    btnDaily.click();
    expect(hudRivalDelta.hidden).toBe(true);
    for (let i = 0; i < 400 && app.engine.getState() === 'PLAYING'; i += 1) {
      vi.advanceTimersByTime(16);
    }
    if (app.engine.getState() === 'REVIVE_OFFER') {
      btnReviveSkip.click();
    }
    expect(app.engine.getState()).toBe('GAME_OVER');

    btnBackMenu.click();
    expect(app.engine.getState()).toBe('MENU');
    expect(app.engine.getMode()).toBe('duel');
    expect(hudScore.textContent).toBe('0');
    expect(hudCombo.textContent).toBe('x1');
    expect(hudRivalDelta.hidden).toBe(false);
    expect(hudRivalDelta.textContent).toBe('+0 · VS Maya');
    expect(rivalBanner.hidden).toBe(false);
    expect(btnPlay.textContent).toBe('RACE RIVAL');

    app.destroy();
  });

  it('aborts stale Double Daily continuation if run restarts mid-ad and gates retry/menu while adInFlight (GAP-7)', async () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);

    let resolveDailyAd!: (res: {
      completed: boolean;
      placement: 'rewarded_double_daily';
      rewardGranted: boolean;
    }) => void;

    const app = createGameApp({
      root,
      search: '?mode=daily',
      monetizationHooks: {
        isSandbox: () => true,
        getEntitlements: () => DEFAULT_ENTITLEMENT_STATE,
        canOfferRewardedRevive: () => false,
        shouldShowInterstitial: () => false,
        requestAd: () =>
          new Promise((resolve) => {
            resolveDailyAd = resolve;
          }),
        consumeReviveToken: () => false,
      },
    });

    const btnPlay = root.querySelector<HTMLButtonElement>(SELECTORS.btnPlay)!;
    const btnReviveSkip = root.querySelector<HTMLButtonElement>(SELECTORS.btnReviveSkip)!;
    const btnRetry = root.querySelector<HTMLButtonElement>(SELECTORS.btnRetry)!;
    const btnBackMenu = Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent === 'MAIN MENU'
    )!;
    const finalScore = root.querySelector<HTMLElement>(SELECTORS.finalScore)!;
    const btnDoubleDaily = Array.from(root.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('2X DAILY POINTS')
    )!;

    // Run 1 -> GAME_OVER
    btnPlay.click();
    for (let i = 0; i < 400 && app.engine.getState() === 'PLAYING'; i += 1) {
      vi.advanceTimersByTime(16);
    }
    if (app.engine.getState() === 'REVIVE_OFFER') {
      btnReviveSkip.click();
    }
    expect(app.engine.getState()).toBe('GAME_OVER');

    // Trigger Double Daily ad -> retry & menu buttons disabled while adInFlight
    btnDoubleDaily.click();
    expect(btnRetry.disabled).toBe(true);
    expect(btnBackMenu.disabled).toBe(true);

    // Even if engine.retry() is invoked programmatically while Run 1's ad is pending, Run 2 reaches GAME_OVER
    app.engine.retry();
    for (let i = 0; i < 400 && app.engine.getState() === 'PLAYING'; i += 1) {
      vi.advanceTimersByTime(16);
    }
    if (app.engine.getState() === 'REVIVE_OFFER') {
      btnReviveSkip.click();
    }
    expect(app.engine.getState()).toBe('GAME_OVER');
    const run2ScoreBefore = finalScore.textContent;

    // Resolve stale Run 1 ad -> must NOT double Run 2's score or mark 2X DAILY CLAIMED
    resolveDailyAd({
      completed: true,
      placement: 'rewarded_double_daily',
      rewardGranted: true,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(finalScore.textContent).toBe(run2ScoreBefore);
    expect(btnDoubleDaily.textContent).toBe('2X DAILY POINTS (WATCH AD)');

    app.destroy();
  });

  it('does not show COPIED! when clipboard and execCommand both fail, and avoids false checkout activation toasts (GAP-6 & GAP-7)', async () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);

    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn().mockRejectedValue(new Error('denied')),
      },
      configurable: true,
    });
    Object.defineProperty(document, 'execCommand', {
      value: vi.fn(() => false),
      configurable: true,
    });

    const app = createGameApp({
      root,
      search: '?checkout=success&sku=ad_free_pass',
      monetizationHooks: {
        isSandbox: () => false,
        getEntitlements: () => DEFAULT_ENTITLEMENT_STATE,
        canOfferRewardedRevive: () => false,
        shouldShowInterstitial: () => false,
        requestAd: async (placement) => ({
          completed: true,
          placement,
          rewardGranted: false,
        }),
        consumeReviveToken: () => false,
        purchaseSku: async () => ({
          success: true,
          skuId: 'ad_free_pass',
          entitlements: DEFAULT_ENTITLEMENT_STATE,
          message: 'Redirecting to Stripe Checkout...',
        }),
      },
    });

    await Promise.resolve();
    await Promise.resolve();
    const toastEl = root.querySelector<HTMLElement>('.toast')!;
    expect(toastEl.textContent).not.toBe('Purchase activated!');

    // Live redirect must not toast 'Purchase activated!'
    const checkoutStatus = root.querySelector<HTMLElement>(SELECTORS.checkoutStatus)!;
    root.querySelector<HTMLButtonElement>(SELECTORS.btnShop)!.click();
    root.querySelector<HTMLButtonElement>(SELECTORS.skuAdFreePass)!.click();
    root.querySelector<HTMLButtonElement>(SELECTORS.btnCheckoutConfirm)!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(checkoutStatus.textContent).toContain('Redirecting');
    vi.advanceTimersByTime(150);
    expect(toastEl.textContent).not.toBe('Purchase activated!');

    // Clipboard failure on CHALLENGE must not show COPIED!
    app.engine.startRun('share-fail-seed', 'classic');
    for (let i = 0; i < 400 && app.engine.getState() === 'PLAYING'; i += 1) {
      vi.advanceTimersByTime(16);
    }
    if (app.engine.getState() === 'REVIVE_OFFER') {
      root.querySelector<HTMLButtonElement>(SELECTORS.btnReviveSkip)!.click();
    }
    expect(app.engine.getState()).toBe('GAME_OVER');

    const btnShareChallenge = root.querySelector<HTMLButtonElement>(
      SELECTORS.btnShareChallenge
    )!;
    btnShareChallenge.click();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(btnShareChallenge.textContent).toBe('CHALLENGE');
    expect(toastEl.textContent).toContain('Copy failed');

    app.destroy();
  });
});
