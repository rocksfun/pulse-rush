import { SoundEngine } from '../audio/soundEngine.ts';
import {
  SKU_CATALOG,
  SKU_TEST_IDS,
  TEST_IDS,
  type AdPlacement,
  type AdResult,
  type GameMode,
  type GameState,
  type MonetizationHooks,
  type RivalGhostPayload,
  type RunSummary,
  type ShareHooks,
  type SkuId,
  type TimingGrade,
} from '../contracts/index.ts';
import { PulseEngine } from '../engine/pulseEngine.ts';
import { createMonetizationController } from '../monetization/index.ts';
import { parseLaunchParams, type LaunchParams } from '../prng/index.ts';
import {
  createGhostProvider,
  fetchDailyLeaderboard,
  getDailyState,
  recordDailyRun,
  RivalLedger,
  type DailyLeaderboardResult,
} from '../rival/index.ts';
import {
  buildAppUrl,
  buildWordleEmojiSummary,
  copyToClipboardWithFallback,
  renderShareCardPng,
  shareDuelChallenge,
  shareOrDownloadCard,
  type RivalShareContext,
} from '../share/index.ts';
import { TelemetryClient } from '../telemetry/index.ts';

const BEST_SCORE_STORAGE_KEY = 'pulse_rush_best_v1';

export interface GameAppOptions {
  root: HTMLElement;
  search?: string;
  sound?: SoundEngine;
  monetizationHooks?: MonetizationHooks;
  shareHooks?: ShareHooks;
  telemetry?: TelemetryClient;
  apiBaseUrl?: string;
}

export interface GameAppController {
  engine: PulseEngine;
  sound: SoundEngine;
  telemetry: TelemetryClient;
  getLaunchParams: () => LaunchParams;
  setMonetizationHooks: (hooks: MonetizationHooks) => void;
  setShareHooks: (hooks: ShareHooks) => void;
  setExternalModalOpen: (id: string, open: boolean) => void;
  destroy: () => void;
}

function resolveDefaultApiBaseUrl(): string {
  try {
    const env = (
      import.meta as unknown as { env?: Record<string, string | undefined> }
    ).env;
    return env?.VITE_API_BASE_URL?.trim() ?? '';
  } catch {
    return '';
  }
}

function readBestScore(): number {
  try {
    const raw = window.localStorage.getItem(BEST_SCORE_STORAGE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

function writeBestScore(score: number): void {
  try {
    window.localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(Math.floor(score)));
  } catch {
    // Ignore storage errors
  }
}

export function formatEmojiRunStrip(grades: readonly TimingGrade[]): string {
  if (grades.length === 0) return '⚡';
  return grades
    .slice(0, 24)
    .map((g) => {
      switch (g) {
        case 'PERFECT':
          return '🟩';
        case 'GRAZE':
          return '🟨';
        case 'GOOD':
          return '🟦';
        case 'MISS':
          return '💥';
      }
    })
    .join('');
}

export function createGameApp(options: GameAppOptions): GameAppController {
  const { root } = options;
  const searchStr =
    options.search ?? (typeof window !== 'undefined' ? window.location.search : '');
  const launch = parseLaunchParams(searchStr);
  const sound = options.sound ?? new SoundEngine();
  const apiBaseUrl = options.apiBaseUrl ?? resolveDefaultApiBaseUrl();
  const rivalLedger = new RivalLedger();
  const ownsTelemetry = !options.telemetry;
  const telemetry =
    options.telemetry ?? new TelemetryClient({ apiBaseUrl });

  let bestScore = readBestScore();
  let sessionCounter = 0;
  let runInstanceId = 0;
  let activePendingSku: SkuId | null = null;
  let checkoutInFlight = false;
  let adInFlight = false;
  let doubleDailyClaimed = false;
  let doubleDailyInFlight = false;
  let activeDisplayedSummary: RunSummary | null = null;
  let cachedShareCard: {
    summary: RunSummary;
    score: number;
    promise: Promise<Blob | null>;
  } | null = null;
  let checkoutCloseTimer: number | null = null;
  let adCountdownTimer: number | null = null;
  let toastTimer: number | null = null;
  let shareChallengeResetTimer: number | null = null;
  let currentRunDuel: RivalGhostPayload | null = launch.duel ?? null;
  let destroyed = false;
  const externalModalIds = new Set<string>();

  const monetizationController = createMonetizationController({
    forceSandbox: launch.forceSandbox,
    apiBaseUrl,
    presentSandboxAd: (placement: AdPlacement) => runFallbackAdOverlay(placement),
    telemetry: {
      trackAdOffer: (placement, adMode) => {
        telemetry.track('ad_offer', { placement, adMode });
      },
      trackAdComplete: (res, adMode) => {
        telemetry.track('ad_complete', {
          placement: res.placement,
          rewardGranted: res.rewardGranted,
          adMode,
        });
      },
      trackIapSuccess: (skuId, iapMode) => {
        telemetry.track('iap_success', { skuId, iapMode });
      },
    },
  });

  let monetizationHooks: MonetizationHooks =
    options.monetizationHooks ?? monetizationController;
  let shareHooks: ShareHooks = options.shareHooks ?? {};
  const unsubscribeMonetization = monetizationController.subscribe(() => {
    if (!destroyed && monetizationHooks === monetizationController) {
      syncEntitlementHud();
    }
  });

  // Build root DOM
  const gameRoot = document.createElement('div');
  gameRoot.dataset.testid = TEST_IDS.gameRoot;

  const canvas = document.createElement('canvas');
  canvas.dataset.testid = TEST_IDS.gameCanvas;
  canvas.setAttribute('aria-label', 'PULSE RUSH Arcade Track');
  gameRoot.appendChild(canvas);

  // HUD
  const hud = document.createElement('header');
  hud.className = 'hud';

  const hudLeft = document.createElement('div');
  hudLeft.className = 'hud-group';

  const hudScore = document.createElement('div');
  hudScore.className = 'hud-pill hud-score';
  hudScore.dataset.testid = TEST_IDS.hudScore;
  hudScore.textContent = '0';

  const hudCombo = document.createElement('div');
  hudCombo.className = 'hud-pill hud-combo';
  hudCombo.dataset.testid = TEST_IDS.hudCombo;
  hudCombo.textContent = 'x1';

  const hudRivalDelta = document.createElement('div');
  hudRivalDelta.className = 'hud-pill hud-rival';
  hudRivalDelta.dataset.testid = TEST_IDS.hudRivalDelta;
  hudRivalDelta.hidden = !launch.duel;
  hudRivalDelta.textContent = launch.duel ? `+0 · VS ${launch.duel.rivalName}` : '';

  hudLeft.append(hudScore, hudCombo, hudRivalDelta);

  const hudRight = document.createElement('div');
  hudRight.className = 'hud-group hud-group--right';

  const hudTokens = document.createElement('div');
  hudTokens.className = 'hud-pill hud-tokens';
  hudTokens.dataset.testid = TEST_IDS.hudTokens;
  hudTokens.textContent = '⚡ 0';

  const btnMute = document.createElement('button');
  btnMute.type = 'button';
  btnMute.className = 'btn-icon';
  btnMute.setAttribute('aria-label', 'Toggle sound');
  btnMute.textContent = sound.isMuted() ? '🔇' : '🔊';

  hudRight.append(hudTokens, btnMute);
  hud.append(hudLeft, hudRight);
  gameRoot.appendChild(hud);

  // MENU overlay
  const menuOverlay = document.createElement('section');
  menuOverlay.className = 'overlay overlay--menu';
  menuOverlay.setAttribute('aria-label', 'Main Menu');

  const menuHeader = document.createElement('div');
  menuHeader.className = 'menu-header';

  const titleEl = document.createElement('h1');
  titleEl.className = 'brand-title';
  titleEl.textContent = 'PULSE RUSH';

  const subEl = document.createElement('p');
  subEl.className = 'brand-sub';
  subEl.textContent =
    bestScore > 0 ? `BEST ${bestScore.toLocaleString()} · ONE-THUMB SNAP-DASH` : 'ONE-THUMB SNAP-DASH';

  const rivalBanner = document.createElement('div');
  rivalBanner.className = 'rival-banner';
  rivalBanner.dataset.testid = TEST_IDS.rivalBanner;
  if (launch.duel) {
    rivalBanner.hidden = false;
    rivalBanner.textContent = `Beat ${launch.duel.rivalName}'s ${launch.duel.rivalScore}!`;
  } else {
    rivalBanner.hidden = true;
    rivalBanner.textContent = '';
  }

  const duelNotice = document.createElement('div');
  duelNotice.className = 'duel-notice';
  duelNotice.setAttribute('role', 'status');
  duelNotice.setAttribute('aria-live', 'polite');
  duelNotice.hidden = !launch.duelInvalid;

  const duelNoticeText = document.createElement('span');
  duelNoticeText.className = 'duel-notice-text';
  duelNoticeText.textContent = 'Challenge link invalid or expired — Classic mode ready';

  const duelNoticeDismiss = document.createElement('button');
  duelNoticeDismiss.type = 'button';
  duelNoticeDismiss.className = 'duel-notice-dismiss';
  duelNoticeDismiss.setAttribute('aria-label', 'Dismiss notice');
  duelNoticeDismiss.textContent = '×';
  duelNoticeDismiss.addEventListener('click', () => {
    duelNotice.hidden = true;
  });

  duelNotice.append(duelNoticeText, duelNoticeDismiss);

  menuHeader.append(titleEl, subEl, rivalBanner, duelNotice);

  const menuActions = document.createElement('div');
  menuActions.className = 'menu-actions';

  const btnPlay = document.createElement('button');
  btnPlay.type = 'button';
  btnPlay.className = 'btn btn--primary';
  btnPlay.dataset.testid = TEST_IDS.btnPlay;
  btnPlay.textContent = launch.duel ? 'RACE RIVAL' : 'TAP TO RUSH';

  const menuRow = document.createElement('div');
  menuRow.className = 'menu-row';

  const btnDaily = document.createElement('button');
  btnDaily.type = 'button';
  btnDaily.className = 'btn';
  btnDaily.dataset.testid = TEST_IDS.btnDaily;
  btnDaily.textContent = launch.daily.label;

  const btnShop = document.createElement('button');
  btnShop.type = 'button';
  btnShop.className = 'btn';
  btnShop.dataset.testid = TEST_IDS.btnShop;
  btnShop.textContent = 'SHOP';

  const btnRivals = document.createElement('button');
  btnRivals.type = 'button';
  btnRivals.className = 'btn';
  btnRivals.dataset.testid = TEST_IDS.btnRivals;
  btnRivals.textContent = 'RIVALS';

  menuRow.append(btnDaily, btnShop, btnRivals);

  const menuFooter = document.createElement('div');
  menuFooter.className = 'menu-footer';
  menuFooter.innerHTML = `<a href="./support.html">How to Play</a><span>&middot;</span><a href="./privacy.html">Privacy</a>`;

  menuActions.append(btnPlay, menuRow, menuFooter);
  menuOverlay.append(menuHeader, menuActions);
  gameRoot.appendChild(menuOverlay);

  // REVIVE_OFFER Modal
  const reviveModal = document.createElement('section');
  reviveModal.className = 'overlay';
  reviveModal.dataset.testid = TEST_IDS.reviveModal;
  reviveModal.hidden = true;

  const reviveCard = document.createElement('div');
  reviveCard.className = 'modal-card';
  const reviveTitle = document.createElement('h2');
  reviveTitle.className = 'modal-title';
  reviveTitle.textContent = 'SHATTERED!';
  const reviveSub = document.createElement('p');
  reviveSub.className = 'modal-subtitle';
  reviveSub.textContent = 'Keep your score & combo alive (1x per run)';

  const btnReviveAd = document.createElement('button');
  btnReviveAd.type = 'button';
  btnReviveAd.className = 'btn btn--primary';
  btnReviveAd.dataset.testid = TEST_IDS.btnReviveAd;
  btnReviveAd.textContent = 'REVIVE (WATCH AD)';

  const btnReviveToken = document.createElement('button');
  btnReviveToken.type = 'button';
  btnReviveToken.className = 'btn btn--amber';
  btnReviveToken.dataset.testid = TEST_IDS.btnReviveToken;
  btnReviveToken.textContent = 'USE REVIVE TOKEN (0)';

  const btnReviveSkip = document.createElement('button');
  btnReviveSkip.type = 'button';
  btnReviveSkip.className = 'btn btn--ghost';
  btnReviveSkip.dataset.testid = TEST_IDS.btnReviveSkip;
  btnReviveSkip.textContent = 'NO THANKS';

  reviveCard.append(reviveTitle, reviveSub, btnReviveAd, btnReviveToken, btnReviveSkip);
  reviveModal.appendChild(reviveCard);
  gameRoot.appendChild(reviveModal);

  // GAME_OVER Modal
  const gameoverModal = document.createElement('section');
  gameoverModal.className = 'overlay';
  gameoverModal.dataset.testid = TEST_IDS.gameoverModal;
  gameoverModal.hidden = true;

  const gameoverCard = document.createElement('div');
  gameoverCard.className = 'modal-card';

  const gameoverTitle = document.createElement('h2');
  gameoverTitle.className = 'modal-title';
  gameoverTitle.textContent = 'RUN COMPLETE';

  const finalScoreEl = document.createElement('div');
  finalScoreEl.className = 'final-score-value';
  finalScoreEl.dataset.testid = TEST_IDS.finalScore;
  finalScoreEl.textContent = '0';

  const runStatsEl = document.createElement('p');
  runStatsEl.className = 'modal-subtitle';
  runStatsEl.textContent = '0 gates cleared';

  const emojiPreview = document.createElement('div');
  emojiPreview.className = 'emoji-preview';
  emojiPreview.dataset.testid = TEST_IDS.emojiPreview;
  emojiPreview.textContent = '⚡';

  const btnDoubleDaily = document.createElement('button');
  btnDoubleDaily.type = 'button';
  btnDoubleDaily.className = 'btn btn--amber btn--daily-double';
  btnDoubleDaily.textContent = '2X DAILY POINTS (WATCH AD)';
  btnDoubleDaily.hidden = true;

  const btnRetry = document.createElement('button');
  btnRetry.type = 'button';
  btnRetry.className = 'btn btn--primary';
  btnRetry.dataset.testid = TEST_IDS.btnRetry;
  btnRetry.textContent = 'INSTANT RETRY';

  const shareGrid = document.createElement('div');
  shareGrid.className = 'btn-grid-2';

  const btnShareChallenge = document.createElement('button');
  btnShareChallenge.type = 'button';
  btnShareChallenge.className = 'btn btn--magenta';
  btnShareChallenge.dataset.testid = TEST_IDS.btnShareChallenge;
  btnShareChallenge.textContent = 'CHALLENGE';

  const btnShareCard = document.createElement('button');
  btnShareCard.type = 'button';
  btnShareCard.className = 'btn';
  btnShareCard.dataset.testid = TEST_IDS.btnShareCard;
  btnShareCard.textContent = 'SHARE CARD';

  shareGrid.append(btnShareChallenge, btnShareCard);

  const btnBackMenu = document.createElement('button');
  btnBackMenu.type = 'button';
  btnBackMenu.className = 'btn btn--ghost';
  btnBackMenu.textContent = 'MAIN MENU';

  gameoverCard.append(
    gameoverTitle,
    finalScoreEl,
    runStatsEl,
    emojiPreview,
    btnDoubleDaily,
    btnRetry,
    shareGrid,
    btnBackMenu
  );
  gameoverModal.appendChild(gameoverCard);
  gameRoot.appendChild(gameoverModal);

  // SHOP Modal
  const shopModal = document.createElement('section');
  shopModal.className = 'overlay';
  shopModal.dataset.testid = TEST_IDS.shopModal;
  shopModal.hidden = true;

  const shopCard = document.createElement('div');
  shopCard.className = 'modal-card';
  const shopTitle = document.createElement('h2');
  shopTitle.className = 'modal-title';
  shopTitle.textContent = 'PULSE SHOP';
  const shopSub = document.createElement('p');
  shopSub.className = 'modal-subtitle';
  shopSub.textContent = monetizationHooks.isSandbox()
    ? 'Sandbox Storefront'
    : 'Live Storefront (Stripe)';

  const skuBadges = new Map<SkuId, HTMLSpanElement>();
  const skuList = document.createElement('div');
  skuList.className = 'sku-list';
  for (const sku of SKU_CATALOG) {
    const skuBtn = document.createElement('button');
    skuBtn.type = 'button';
    skuBtn.className = 'sku-btn';
    skuBtn.dataset.testid = SKU_TEST_IDS[sku.id];

    const leftWrap = document.createElement('span');
    const nameEl = document.createElement('span');
    nameEl.className = 'sku-name';
    nameEl.textContent = sku.name;

    const ownedBadge = document.createElement('span');
    ownedBadge.className = 'sku-badge';
    ownedBadge.textContent = 'OWNED';
    ownedBadge.hidden = true;
    nameEl.appendChild(ownedBadge);
    skuBadges.set(sku.id, ownedBadge);

    const descEl = document.createElement('span');
    descEl.className = 'sku-desc';
    descEl.textContent = sku.description;

    leftWrap.append(nameEl, descEl);

    const priceEl = document.createElement('span');
    priceEl.className = 'sku-price';
    priceEl.textContent = sku.priceLabel;

    skuBtn.append(leftWrap, priceEl);
    skuBtn.addEventListener('click', () => {
      activePendingSku = sku.id;
      checkoutInFlight = false;
      btnCheckoutConfirm.disabled = false;
      telemetry.track('checkout_start', {
        skuId: sku.id,
        iapMode: monetizationHooks.isSandbox() ? 'sandbox' : 'live',
      });
      checkoutStatus.textContent = `${sku.name} (${sku.priceLabel}) — ${
        monetizationHooks.isSandbox() ? 'Sandbox Checkout Ready' : 'Stripe Checkout Ready'
      }`;
      checkoutModal.hidden = false;
      syncMenuAriaHidden();
    });
    skuList.appendChild(skuBtn);
  }

  const btnCloseShop = document.createElement('button');
  btnCloseShop.type = 'button';
  btnCloseShop.className = 'btn btn--ghost';
  btnCloseShop.dataset.testid = TEST_IDS.btnCloseShop;
  btnCloseShop.textContent = 'CLOSE';

  shopCard.append(shopTitle, shopSub, skuList, btnCloseShop);
  shopModal.appendChild(shopCard);
  gameRoot.appendChild(shopModal);

  // AD Overlay (Sandbox 3s fallback)
  const adOverlay = document.createElement('section');
  adOverlay.className = 'overlay';
  adOverlay.dataset.testid = TEST_IDS.adOverlay;
  adOverlay.hidden = true;

  const adCard = document.createElement('div');
  adCard.className = 'modal-card';
  const adTitle = document.createElement('h2');
  adTitle.className = 'modal-title';
  adTitle.textContent = 'SPONSORED PULSE';
  const adCountdown = document.createElement('div');
  adCountdown.className = 'ad-countdown-badge';
  adCountdown.dataset.testid = TEST_IDS.adCountdown;
  adCountdown.textContent = '3';
  const btnAdClaim = document.createElement('button');
  btnAdClaim.type = 'button';
  btnAdClaim.className = 'btn btn--primary';
  btnAdClaim.dataset.testid = TEST_IDS.btnAdClaim;
  btnAdClaim.disabled = true;
  btnAdClaim.textContent = 'CLAIM REWARD';

  adCard.append(adTitle, adCountdown, btnAdClaim);
  adOverlay.appendChild(adCard);
  gameRoot.appendChild(adOverlay);

  // CHECKOUT Modal (Sandbox fallback)
  const checkoutModal = document.createElement('section');
  checkoutModal.className = 'overlay';
  checkoutModal.dataset.testid = TEST_IDS.checkoutModal;
  checkoutModal.hidden = true;

  const checkoutCard = document.createElement('div');
  checkoutCard.className = 'modal-card';
  const checkoutTitle = document.createElement('h2');
  checkoutTitle.className = 'modal-title';
  checkoutTitle.textContent = 'SANDBOX CHECKOUT';
  const checkoutStatus = document.createElement('p');
  checkoutStatus.className = 'modal-subtitle';
  checkoutStatus.dataset.testid = TEST_IDS.checkoutStatus;
  checkoutStatus.textContent = 'Ready';

  const btnCheckoutConfirm = document.createElement('button');
  btnCheckoutConfirm.type = 'button';
  btnCheckoutConfirm.className = 'btn btn--primary';
  btnCheckoutConfirm.dataset.testid = TEST_IDS.btnCheckoutConfirm;
  btnCheckoutConfirm.textContent = 'COMPLETE TEST PURCHASE';

  const btnCheckoutCancel = document.createElement('button');
  btnCheckoutCancel.type = 'button';
  btnCheckoutCancel.className = 'btn btn--ghost';
  btnCheckoutCancel.dataset.testid = TEST_IDS.btnCheckoutCancel;
  btnCheckoutCancel.textContent = 'CANCEL';

  checkoutCard.append(checkoutTitle, checkoutStatus, btnCheckoutConfirm, btnCheckoutCancel);
  checkoutModal.appendChild(checkoutCard);
  gameRoot.appendChild(checkoutModal);

  // Rivals & Daily Leaderboard Modal
  const rivalsDrawer = document.createElement('section');
  rivalsDrawer.className = 'overlay';
  rivalsDrawer.setAttribute('role', 'dialog');
  rivalsDrawer.setAttribute('aria-modal', 'true');
  rivalsDrawer.setAttribute('aria-labelledby', 'rivals-modal-title');
  rivalsDrawer.hidden = true;

  const rivalsCard = document.createElement('div');
  rivalsCard.className = 'modal-card rivals-card';

  const rivalsTitle = document.createElement('h2');
  rivalsTitle.id = 'rivals-modal-title';
  rivalsTitle.className = 'modal-title';
  rivalsTitle.textContent = 'RIVALS & DAILY';

  const rivalsDailySummary = document.createElement('div');
  rivalsDailySummary.className = 'rivals-daily-box';

  const rivalsDailyMeta = document.createElement('p');
  rivalsDailyMeta.className = 'modal-subtitle';

  const btnPlayDailyFromModal = document.createElement('button');
  btnPlayDailyFromModal.type = 'button';
  btnPlayDailyFromModal.className = 'btn btn--amber btn--sm';
  btnPlayDailyFromModal.textContent = `PLAY ${launch.daily.label}`;

  const rivalsLeaderboardWrap = document.createElement('div');
  rivalsLeaderboardWrap.className = 'rivals-section';

  const rivalsLedgerWrap = document.createElement('div');
  rivalsLedgerWrap.className = 'rivals-section';

  const btnCloseRivals = document.createElement('button');
  btnCloseRivals.type = 'button';
  btnCloseRivals.className = 'btn btn--primary';
  btnCloseRivals.textContent = 'CLOSE';
  btnCloseRivals.addEventListener('click', () => {
    rivalsDrawer.hidden = true;
    syncMenuAriaHidden();
  });

  rivalsDailySummary.append(rivalsDailyMeta, btnPlayDailyFromModal);
  rivalsCard.append(
    rivalsTitle,
    rivalsDailySummary,
    rivalsLeaderboardWrap,
    rivalsLedgerWrap,
    btnCloseRivals
  );
  rivalsDrawer.appendChild(rivalsCard);
  gameRoot.appendChild(rivalsDrawer);

  // Toast
  const toastEl = document.createElement('div');
  toastEl.className = 'toast';
  toastEl.hidden = true;
  gameRoot.appendChild(toastEl);

  root.appendChild(gameRoot);

  function showToast(message: string): void {
    toastEl.textContent = message;
    toastEl.hidden = false;
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 2200);
  }

  function syncEntitlementHud(): void {
    const ent = monetizationHooks.getEntitlements();
    hudTokens.textContent = `⚡ ${ent.reviveTokens}`;
    btnReviveToken.textContent = `USE REVIVE TOKEN (${ent.reviveTokens})`;
    btnReviveToken.disabled = adInFlight || ent.reviveTokens <= 0;

    const adFreeBadge = skuBadges.get('ad_free_pass');
    if (adFreeBadge) adFreeBadge.hidden = !ent.adFree;
    const rivalBadge = skuBadges.get('rival_pro_bundle');
    if (rivalBadge) rivalBadge.hidden = !ent.rivalPro;
    const seasonBadge = skuBadges.get('season_pass');
    if (seasonBadge) seasonBadge.hidden = !ent.seasonPass;

    engine?.setSkin(ent.activeSkin);
  }

  function runFallbackAdOverlay(placement: AdPlacement): Promise<AdResult> {
    return new Promise((resolve) => {
      let remaining = 3;
      adCountdown.textContent = String(remaining);
      btnAdClaim.disabled = true;
      adOverlay.hidden = false;
      syncMenuAriaHidden();

      if (adCountdownTimer !== null) {
        window.clearInterval(adCountdownTimer);
      }

      const finish = (completed: boolean) => {
        if (adCountdownTimer !== null) {
          window.clearInterval(adCountdownTimer);
          adCountdownTimer = null;
        }
        btnAdClaim.removeEventListener('click', onClaim);
        adOverlay.hidden = true;
        syncMenuAriaHidden();
        resolve({
          completed,
          placement,
          rewardGranted: completed,
        });
      };

      const onClaim = () => {
        finish(true);
      };

      btnAdClaim.addEventListener('click', onClaim);

      adCountdownTimer = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          adCountdown.textContent = 'READY';
          btnAdClaim.disabled = false;
          if (adCountdownTimer !== null) {
            window.clearInterval(adCountdownTimer);
            adCountdownTimer = null;
          }
        } else {
          adCountdown.textContent = String(remaining);
        }
      }, 1000);
    });
  }

  function syncMenuAriaHidden(): void {
    const anyBuiltinOpen =
      !shopModal.hidden ||
      !rivalsDrawer.hidden ||
      !reviveModal.hidden ||
      !gameoverModal.hidden ||
      !checkoutModal.hidden ||
      !adOverlay.hidden;
    const anyDialogVisible = Array.from(
      gameRoot.querySelectorAll<HTMLElement>('[role="dialog"]')
    ).some((el) => !el.hidden && el.getAttribute('aria-hidden') !== 'true');
    const anyModalOpen =
      anyBuiltinOpen || anyDialogVisible || externalModalIds.size > 0;
    if (menuOverlay.hidden || anyModalOpen) {
      menuOverlay.setAttribute('aria-hidden', 'true');
    } else {
      menuOverlay.removeAttribute('aria-hidden');
    }
  }

  function syncAdFlightControls(): void {
    const tokens = monetizationHooks.getEntitlements().reviveTokens;
    btnRetry.disabled = adInFlight;
    btnBackMenu.disabled = adInFlight;
    btnReviveSkip.disabled = adInFlight;
    btnReviveToken.disabled = adInFlight || tokens <= 0;
    btnReviveAd.disabled =
      adInFlight || !(monetizationHooks.canOfferRewardedRevive?.() ?? true);
    btnDoubleDaily.disabled =
      adInFlight || doubleDailyInFlight || doubleDailyClaimed;
  }

  function syncUiState(state: GameState): void {
    menuOverlay.hidden = state !== 'MENU';
    reviveModal.hidden = state !== 'REVIVE_OFFER';
    gameoverModal.hidden = state !== 'GAME_OVER';
    if (state === 'MENU') {
      hudScore.textContent = '0';
      hudCombo.textContent = 'x1';
      hudRivalDelta.hidden = !currentRunDuel;
      hudRivalDelta.textContent = currentRunDuel
        ? `+0 · VS ${currentRunDuel.rivalName}`
        : '';
      rivalBanner.hidden = !launch.duel;
      btnPlay.textContent = launch.duel ? 'RACE RIVAL' : 'TAP TO RUSH';
    }
    syncMenuAriaHidden();
    syncEntitlementHud();
    syncAdFlightControls();
  }

  function nextSessionSeed(preferredSeed?: string): string {
    if (preferredSeed) return preferredSeed;
    sessionCounter += 1;
    return `classic-${sessionCounter}`;
  }

  function getActiveRivalContext(): RivalShareContext | undefined {
    return currentRunDuel
      ? {
          rivalName: currentRunDuel.rivalName,
          rivalScore: currentRunDuel.rivalScore,
        }
      : undefined;
  }

  function warmShareCardCache(summary: RunSummary): void {
    if (destroyed || shareHooks.shareCard || typeof document === 'undefined') {
      cachedShareCard = null;
      return;
    }
    const rivalContext = getActiveRivalContext();
    const footerUrl = buildAppUrl({});
    const promise = renderShareCardPng(summary, {
      dailyNumber: launch.daily.dayNumber,
      rivalContext,
      footerUrl,
    }).catch(() => null);
    cachedShareCard = { summary, score: summary.score, promise };
  }

  function formatDeltaLabel(delta: number): string {
    return delta >= 0 ? `AHEAD +${delta}` : `BEHIND ${delta}`;
  }

  function renderDailyLeaderboardSection(result: DailyLeaderboardResult): void {
    rivalsLeaderboardWrap.replaceChildren();

    const headerRow = document.createElement('div');
    headerRow.className = 'rivals-section-head';

    const heading = document.createElement('h3');
    heading.className = 'rivals-section-title';
    heading.textContent = `${result.label} LEADERBOARD`;

    const badge = document.createElement('span');
    badge.className = 'rivals-badge';
    badge.textContent =
      result.source === 'api' ? 'Live Leaderboard' : 'Local Seeded Rivals';

    headerRow.append(heading, badge);
    rivalsLeaderboardWrap.appendChild(headerRow);

    const list = document.createElement('div');
    list.className = 'rivals-list';
    for (const entry of result.entries.slice(0, 6)) {
      const row = document.createElement('div');
      row.className = entry.isPlayer
        ? 'rivals-row rivals-row--player'
        : 'rivals-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'rivals-row-name';
      nameEl.textContent = `#${entry.rank} ${entry.name}`;

      const scoreEl = document.createElement('span');
      scoreEl.className = 'rivals-row-score';
      scoreEl.textContent = entry.score.toLocaleString('en-US');

      row.append(nameEl, scoreEl);
      list.appendChild(row);
    }
    rivalsLeaderboardWrap.appendChild(list);
  }

  function renderRivalsModalContent(): void {
    const dailyState = getDailyState();
    const todayBest = dailyState.scoresByDate[launch.daily.dateKey] ?? 0;
    rivalsDailyMeta.textContent = `${launch.daily.label} · 🔥 Streak: ${dailyState.currentStreak}d (Best ${dailyState.bestStreak}d) · Today: ${todayBest.toLocaleString('en-US')}`;

    rivalsLedgerWrap.replaceChildren();
    const ledgerHeading = document.createElement('h3');
    ledgerHeading.className = 'rivals-section-title';
    ledgerHeading.textContent = 'HEAD-TO-HEAD RIVALS';
    rivalsLedgerWrap.appendChild(ledgerHeading);

    const entries = rivalLedger.getEntries();
    if (entries.length === 0) {
      const emptyEl = document.createElement('p');
      emptyEl.className = 'modal-subtitle';
      emptyEl.textContent =
        'No rivals yet — race a ?duel= link or share a challenge!';
      rivalsLedgerWrap.appendChild(emptyEl);
    } else {
      const ledgerList = document.createElement('div');
      ledgerList.className = 'rivals-list';
      for (const entry of entries.slice(0, 8)) {
        const row = document.createElement('div');
        row.className = 'rivals-ledger-row';

        const info = document.createElement('div');
        info.className = 'rivals-ledger-info';

        const topLine = document.createElement('div');
        topLine.className = 'rivals-row-name';
        const tiePart = entry.ties > 0 ? `-${entry.ties}` : '';
        topLine.textContent = `${entry.rivalName} · ${entry.wins}W-${entry.losses}L${tiePart}`;

        const subLine = document.createElement('div');
        subLine.className = 'rivals-row-meta';
        subLine.textContent = `Best ${entry.playerBestScore.toLocaleString('en-US')} vs ${entry.rivalScore.toLocaleString('en-US')}`;

        info.append(topLine, subLine);

        const revengeBtn = document.createElement('button');
        revengeBtn.type = 'button';
        revengeBtn.className = 'btn btn--magenta btn--sm';
        revengeBtn.textContent = 'SEND REVENGE';
        revengeBtn.addEventListener('click', async () => {
          telemetry.track('share_click', { method: 'revenge' });
          const revengeUrl = rivalLedger.buildRevengeUrl(
            entry,
            engine.getLastSummary(),
            buildAppUrl({})
          );
          const taunt = `⚡ PULSE RUSH REVENGE vs ${entry.rivalName} (${entry.wins}W-${entry.losses}L)\n${revengeUrl}`;
          const copied = await copyToClipboardWithFallback(taunt);
          if (destroyed) return;
          if (copied) {
            revengeBtn.textContent = 'REVENGE COPIED!';
            showToast('Revenge challenge copied!');
            window.setTimeout(() => {
              if (!destroyed) {
                revengeBtn.textContent = 'SEND REVENGE';
              }
            }, 1800);
          } else {
            showToast('Copy failed — copy link manually');
          }
        });

        row.append(info, revengeBtn);
        ledgerList.appendChild(row);
      }
      rivalsLedgerWrap.appendChild(ledgerList);
    }

    const recent = rivalLedger.getRecentDuels().slice(0, 3);
    if (recent.length > 0) {
      const recentTitle = document.createElement('h4');
      recentTitle.className = 'rivals-recent-title';
      recentTitle.textContent = 'RECENT DUELS';
      rivalsLedgerWrap.appendChild(recentTitle);

      const recentList = document.createElement('div');
      recentList.className = 'rivals-list';
      for (const item of recent) {
        const row = document.createElement('div');
        row.className = 'rivals-row';

        const left = document.createElement('span');
        left.className = 'rivals-row-name';
        left.textContent = `VS ${item.rivalName} (${item.outcome})`;

        const right = document.createElement('span');
        right.className = 'rivals-row-score';
        right.textContent = `${item.playerScore} vs ${item.rivalScore}`;

        row.append(left, right);
        recentList.appendChild(row);
      }
      rivalsLedgerWrap.appendChild(recentList);
    }
  }

  function startModeRun(
    mode: GameMode,
    seed: string,
    duelPayload: RivalGhostPayload | null
  ): void {
    currentRunDuel = duelPayload;
    engine.setGhostProvider(
      duelPayload ? createGhostProvider(duelPayload) : null
    );
    engine.startRun(seed, mode);
  }

  const engine = new PulseEngine(canvas, sound, {
    onStateChange: (state) => {
      syncUiState(state);
    },
    onScoreChange: (score, combo, _gatesCleared, rivalDelta) => {
      hudScore.textContent = String(score);
      hudCombo.textContent = `x${Math.max(1, combo)}`;
      if (rivalDelta !== undefined) {
        hudRivalDelta.hidden = false;
        hudRivalDelta.textContent = formatDeltaLabel(rivalDelta);
      }
    },
    onRunStart: (seed, mode) => {
      runInstanceId += 1;
      adInFlight = false;
      doubleDailyClaimed = false;
      doubleDailyInFlight = false;
      activeDisplayedSummary = null;
      cachedShareCard = null;
      btnShareCard.disabled = false;
      btnDoubleDaily.hidden = true;
      btnDoubleDaily.disabled = false;
      btnDoubleDaily.textContent = '2X DAILY POINTS (WATCH AD)';
      syncAdFlightControls();
      if (monetizationHooks === monetizationController) {
        monetizationController.resetRunState();
      }
      telemetry.track('run_start', { seed }, mode);

      duelNotice.hidden = true;
      btnShareChallenge.textContent = 'CHALLENGE';
      if (shareChallengeResetTimer !== null) {
        window.clearTimeout(shareChallengeResetTimer);
        shareChallengeResetTimer = null;
      }
      hudScore.textContent = '0';
      hudCombo.textContent = 'x1';
      hudRivalDelta.hidden = mode !== 'duel';
      hudRivalDelta.textContent =
        mode === 'duel' && currentRunDuel
          ? `+0 · VS ${currentRunDuel.rivalName}`
          : '';
    },
    onRunEnd: (summary: RunSummary) => {
      const capturedRunId = runInstanceId;
      activeDisplayedSummary = { ...summary };
      if (summary.score > bestScore) {
        bestScore = summary.score;
        writeBestScore(bestScore);
        subEl.textContent = `BEST ${bestScore.toLocaleString()} · ONE-THUMB SNAP-DASH`;
      }
      if (summary.mode === 'daily') {
        recordDailyRun(launch.daily, summary.score);
        btnDoubleDaily.hidden = false;
        btnDoubleDaily.disabled = false;
        btnDoubleDaily.textContent = '2X DAILY POINTS (WATCH AD)';
      } else {
        btnDoubleDaily.hidden = true;
      }
      if (summary.mode === 'duel' && currentRunDuel) {
        rivalLedger.recordDuelOutcome(currentRunDuel, summary);
      }

      finalScoreEl.textContent = summary.score.toLocaleString();
      runStatsEl.textContent = `${summary.gatesCleared} gates · Max combo x${Math.max(1, summary.maxCombo)}`;

      const customEmoji = shareHooks.buildEmojiSummary?.(
        summary,
        launch.daily.dayNumber
      );
      emojiPreview.textContent =
        customEmoji ??
        buildWordleEmojiSummary(
          summary,
          launch.daily.dayNumber,
          getActiveRivalContext()
        );
      warmShareCardCache(activeDisplayedSummary);

      telemetry.track(
        'run_end',
        {
          score: summary.score,
          gatesCleared: summary.gatesCleared,
          maxCombo: summary.maxCombo,
        },
        summary.mode
      );

      const showInterstitial =
        monetizationHooks.shouldShowInterstitial?.() ?? false;
      if (showInterstitial) {
        gameoverModal.hidden = true;
        syncMenuAriaHidden();
        adInFlight = true;
        syncAdFlightControls();
        void monetizationHooks
          .requestAd('interstitial_post_run')
          .catch(() => ({
            completed: false,
            placement: 'interstitial_post_run' as const,
            rewardGranted: false,
          }))
          .finally(() => {
            if (capturedRunId !== runInstanceId) return;
            adInFlight = false;
            syncAdFlightControls();
            if (!destroyed && engine.getState() === 'GAME_OVER') {
              gameoverModal.hidden = false;
              syncMenuAriaHidden();
            }
          });
      }
    },
  });

  // Initial menu track
  const initialMode: GameMode = launch.mode;
  const initialSeed = launch.seed ?? 'classic-1';
  if (launch.duel) {
    engine.setGhostProvider(createGhostProvider(launch.duel));
    telemetry.track(
      'duel_accept',
      { seed: launch.duel.seed, rivalScore: launch.duel.rivalScore },
      'duel'
    );
  }
  engine.prepareMenu(initialSeed, initialMode);
  syncEntitlementHud();
  syncUiState('MENU');

  if (searchStr.includes('checkout=')) {
    void monetizationController
      .handleCheckoutReturn(searchStr)
      .then((res) => {
        if (destroyed) return;
        syncEntitlementHud();
        if (res.status === 'success' && res.synced) {
          showToast('Purchase activated!');
        } else if (res.status === 'pending') {
          showToast('Purchase pending verification — check Shop shortly');
        } else if (res.status === 'error') {
          showToast('Could not verify purchase — retry from Shop');
        } else if (res.status === 'cancel') {
          showToast('Checkout cancelled — no charge made');
        }
      })
      .catch(() => {});
  }

  // Wire button handlers
  btnMute.addEventListener('click', () => {
    const muted = sound.toggleMute();
    btnMute.textContent = muted ? '🔇' : '🔊';
  });

  btnPlay.addEventListener('click', () => {
    if (launch.duel) {
      startModeRun('duel', launch.duel.seed, launch.duel);
    } else if (launch.mode === 'daily') {
      startModeRun('daily', launch.daily.seed, null);
    } else {
      startModeRun('classic', nextSessionSeed(launch.seed), null);
    }
  });

  btnDaily.addEventListener('click', () => {
    startModeRun('daily', launch.daily.seed, null);
  });

  btnPlayDailyFromModal.addEventListener('click', () => {
    rivalsDrawer.hidden = true;
    syncMenuAriaHidden();
    startModeRun('daily', launch.daily.seed, null);
  });

  btnShop.addEventListener('click', () => {
    if (monetizationHooks.openShop) {
      monetizationHooks.openShop();
    } else {
      shopModal.hidden = false;
      syncMenuAriaHidden();
    }
  });

  btnCloseShop.addEventListener('click', () => {
    shopModal.hidden = true;
    syncMenuAriaHidden();
  });

  btnCheckoutConfirm.addEventListener('click', async () => {
    if (!activePendingSku || checkoutInFlight) return;
    checkoutInFlight = true;
    btnCheckoutConfirm.disabled = true;
    let isLiveRedirect = false;
    let toastMessage = 'Purchase activated!';
    try {
      if (monetizationHooks.purchaseSku) {
        const res = await monetizationHooks.purchaseSku(activePendingSku);
        if (!res.success) {
          checkoutStatus.textContent =
            res.message ?? 'Purchase failed — please try again';
          checkoutModal.hidden = false;
          checkoutInFlight = false;
          btnCheckoutConfirm.disabled = false;
          return;
        }
        const resMessage = res.message ?? 'Purchase complete';
        checkoutStatus.textContent = resMessage;
        isLiveRedirect =
          !monetizationHooks.isSandbox() && /redirect/i.test(resMessage);
        if (isLiveRedirect) {
          toastMessage = resMessage;
        }
        syncEntitlementHud();
      }
      if (checkoutCloseTimer !== null) {
        window.clearTimeout(checkoutCloseTimer);
      }
      checkoutCloseTimer = window.setTimeout(() => {
        checkoutCloseTimer = null;
        checkoutModal.hidden = true;
        checkoutInFlight = false;
        btnCheckoutConfirm.disabled = false;
        syncMenuAriaHidden();
        showToast(toastMessage);
      }, 150);
    } catch {
      checkoutInFlight = false;
      btnCheckoutConfirm.disabled = false;
      checkoutStatus.textContent = 'Purchase failed — try again';
    }
  });

  btnCheckoutCancel.addEventListener('click', () => {
    if (checkoutInFlight) return;
    checkoutStatus.textContent = 'Checkout cancelled — no charge made';
    checkoutModal.hidden = true;
    syncMenuAriaHidden();
  });

  btnRivals.addEventListener('click', () => {
    if (shareHooks.openRivals) {
      shareHooks.openRivals();
    } else {
      renderRivalsModalContent();
      rivalsDrawer.hidden = false;
      syncMenuAriaHidden();
      void fetchDailyLeaderboard(launch.daily, apiBaseUrl).then((result) => {
        if (!destroyed && !rivalsDrawer.hidden) {
          renderDailyLeaderboardSection(result);
        }
      });
    }
  });

  btnReviveAd.addEventListener('click', async () => {
    if (adInFlight) return;
    const capturedRunId = runInstanceId;
    adInFlight = true;
    syncAdFlightControls();
    try {
      const res = await monetizationHooks.requestAd('rewarded_revive');
      if (destroyed || capturedRunId !== runInstanceId) return;
      if (res.completed && res.rewardGranted) {
        engine.revive();
      }
    } finally {
      if (capturedRunId === runInstanceId) {
        adInFlight = false;
        syncEntitlementHud();
        syncAdFlightControls();
      }
    }
  });

  btnReviveToken.addEventListener('click', () => {
    if (adInFlight || engine.getState() !== 'REVIVE_OFFER') return;
    if (monetizationHooks.consumeReviveToken()) {
      syncEntitlementHud();
      engine.revive();
    }
  });

  btnReviveSkip.addEventListener('click', () => {
    if (adInFlight) return;
    engine.skipRevive();
  });

  btnDoubleDaily.addEventListener('click', async () => {
    if (
      !activeDisplayedSummary ||
      activeDisplayedSummary.mode !== 'daily' ||
      doubleDailyClaimed ||
      doubleDailyInFlight ||
      adInFlight
    ) {
      return;
    }
    const capturedRunId = runInstanceId;
    doubleDailyInFlight = true;
    adInFlight = true;
    syncAdFlightControls();
    try {
      const res = await monetizationHooks.requestAd('rewarded_double_daily');
      if (
        destroyed ||
        capturedRunId !== runInstanceId ||
        engine.getState() !== 'GAME_OVER' ||
        !activeDisplayedSummary
      ) {
        return;
      }
      if (res.completed && res.rewardGranted) {
        doubleDailyClaimed = true;
        const doubledScore = activeDisplayedSummary.score * 2;
        activeDisplayedSummary = {
          ...activeDisplayedSummary,
          score: doubledScore,
        };
        warmShareCardCache(activeDisplayedSummary);
        finalScoreEl.textContent = doubledScore.toLocaleString();
        if (doubledScore > bestScore) {
          bestScore = doubledScore;
          writeBestScore(bestScore);
          subEl.textContent = `BEST ${bestScore.toLocaleString()} · ONE-THUMB SNAP-DASH`;
        }
        recordDailyRun(launch.daily, doubledScore);
        const customEmoji = shareHooks.buildEmojiSummary?.(
          activeDisplayedSummary,
          launch.daily.dayNumber
        );
        emojiPreview.textContent =
          customEmoji ??
          buildWordleEmojiSummary(
            activeDisplayedSummary,
            launch.daily.dayNumber,
            getActiveRivalContext()
          );
        btnDoubleDaily.textContent = '2X DAILY CLAIMED';
        btnDoubleDaily.disabled = true;
        showToast('2x Daily Points Claimed!');
      } else if (!doubleDailyClaimed) {
        btnDoubleDaily.disabled = false;
      }
    } finally {
      if (capturedRunId === runInstanceId) {
        doubleDailyInFlight = false;
        adInFlight = false;
        syncAdFlightControls();
      }
    }
  });

  btnRetry.addEventListener('click', () => {
    if (adInFlight || doubleDailyInFlight) return;
    // Immediate < 0.2s restart
    engine.retry();
  });

  btnBackMenu.addEventListener('click', () => {
    if (adInFlight || doubleDailyInFlight) return;
    runInstanceId += 1;
    activeDisplayedSummary = null;
    cachedShareCard = null;
    doubleDailyInFlight = false;
    doubleDailyClaimed = false;
    btnShareCard.disabled = false;
    btnShareChallenge.textContent = 'CHALLENGE';
    if (shareChallengeResetTimer !== null) {
      window.clearTimeout(shareChallengeResetTimer);
      shareChallengeResetTimer = null;
    }
    currentRunDuel = launch.duel ?? null;
    engine.setGhostProvider(
      launch.duel ? createGhostProvider(launch.duel) : null
    );
    engine.prepareMenu(initialSeed, initialMode);
  });

  btnShareChallenge.addEventListener('click', async () => {
    const summary = activeDisplayedSummary ?? engine.getLastSummary();
    if (!summary) return;
    const capturedRunId = runInstanceId;
    telemetry.track('share_click', { method: 'challenge', score: summary.score }, summary.mode);
    let shared = true;
    if (shareHooks.shareChallenge) {
      await shareHooks.shareChallenge(summary);
    } else {
      const shareRes = await shareDuelChallenge(summary, {
        dailyNumber: launch.daily.dayNumber,
        rivalContext: getActiveRivalContext(),
      });
      shared = shareRes.shared;
    }
    if (destroyed || capturedRunId !== runInstanceId) return;
    if (shared) {
      btnShareChallenge.textContent = 'COPIED!';
      if (shareChallengeResetTimer !== null) {
        window.clearTimeout(shareChallengeResetTimer);
      }
      shareChallengeResetTimer = window.setTimeout(() => {
        shareChallengeResetTimer = null;
        if (!destroyed) {
          btnShareChallenge.textContent = 'CHALLENGE';
        }
      }, 1800);
      showToast('Challenge copied!');
    } else {
      btnShareChallenge.textContent = 'CHALLENGE';
      showToast('Copy failed — copy link from summary');
    }
  });

  btnShareCard.addEventListener('click', async () => {
    const summary = activeDisplayedSummary ?? engine.getLastSummary();
    if (!summary) return;
    const capturedRunId = runInstanceId;
    telemetry.track('share_click', { method: 'card', score: summary.score }, summary.mode);
    btnShareCard.disabled = true;
    try {
      if (shareHooks.shareCard) {
        await shareHooks.shareCard(summary);
        if (destroyed || capturedRunId !== runInstanceId) return;
        showToast('Card shared!');
        return;
      }
      const rivalContext = getActiveRivalContext();
      const footerUrl = buildAppUrl({});
      const cachedBlob =
        cachedShareCard &&
        cachedShareCard.summary === summary &&
        cachedShareCard.score === summary.score
          ? await cachedShareCard.promise
          : null;
      if (destroyed || capturedRunId !== runInstanceId) return;
      const blob =
        cachedBlob ??
        (await renderShareCardPng(summary, {
          dailyNumber: launch.daily.dayNumber,
          rivalContext,
          footerUrl,
        }));
      if (destroyed || capturedRunId !== runInstanceId) return;
      const result = await shareOrDownloadCard(blob, summary, {
        dailyNumber: launch.daily.dayNumber,
        rivalContext,
        footerUrl,
      });
      if (destroyed || capturedRunId !== runInstanceId) return;
      if (result.method === 'webshare') {
        showToast(result.shared ? 'Card shared!' : 'Share cancelled');
      } else {
        showToast('9:16 PNG card downloaded!');
      }
    } catch {
      if (destroyed || capturedRunId !== runInstanceId) return;
      const copied = await copyToClipboardWithFallback(emojiPreview.textContent ?? '');
      if (destroyed || capturedRunId !== runInstanceId) return;
      showToast(copied ? 'Score summary copied!' : 'Share failed — copy score from summary');
    } finally {
      if (capturedRunId === runInstanceId) {
        btnShareCard.disabled = false;
      }
    }
  });

  return {
    engine,
    sound,
    telemetry,
    getLaunchParams: () => launch,
    setMonetizationHooks: (hooks) => {
      monetizationHooks = hooks;
      syncEntitlementHud();
    },
    setShareHooks: (hooks) => {
      shareHooks = hooks;
      cachedShareCard = null;
    },
    setExternalModalOpen: (id, open) => {
      if (open) {
        externalModalIds.add(id);
      } else {
        externalModalIds.delete(id);
      }
      syncMenuAriaHidden();
    },
    destroy: () => {
      destroyed = true;
      cachedShareCard = null;
      unsubscribeMonetization();
      if (checkoutCloseTimer !== null) window.clearTimeout(checkoutCloseTimer);
      if (adCountdownTimer !== null) window.clearInterval(adCountdownTimer);
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      if (shareChallengeResetTimer !== null) {
        window.clearTimeout(shareChallengeResetTimer);
      }
      if (ownsTelemetry) {
        telemetry.destroy();
      }
      engine.destroy();
      gameRoot.remove();
    },
  };
}
