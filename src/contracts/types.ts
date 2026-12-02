export type GameState = 'MENU' | 'PLAYING' | 'REVIVE_OFFER' | 'GAME_OVER';

export type TimingGrade = 'PERFECT' | 'GOOD' | 'GRAZE' | 'MISS';

export type GameMode = 'classic' | 'daily' | 'duel';

export interface RunSummary {
  seed: string;
  mode: GameMode;
  score: number;
  gatesCleared: number;
  maxCombo: number;
  perfectCount: number;
  grazeCount: number;
  grades: TimingGrade[];
  checkpoints: number[];
  rivalDelta?: number;
  timestamp: number;
}

export type SkuId =
  | 'ad_free_pass'
  | 'rival_pro_bundle'
  | 'season_pass'
  | 'revive_tokens_15';

export interface EntitlementState {
  adFree: boolean;
  rivalPro: boolean;
  seasonPass: boolean;
  reviveTokens: number;
  unlockedSkins: string[];
  activeSkin: string;
  signature: string;
}

export type AdPlacement =
  | 'rewarded_revive'
  | 'rewarded_double_daily'
  | 'interstitial_post_run';

export interface SkuDefinition {
  id: SkuId;
  name: string;
  priceUsd: number;
  priceLabel: string;
  description: string;
}

// --- M3 Rival & Share Extension Contracts ---
export interface RivalGhostPayload {
  v: 1;
  seed: string;
  rivalName: string;
  rivalScore: number;
  checkpoints: number[];
}

export interface GhostFrame {
  active: boolean;
  rivalName: string;
  rivalScore: number;
  x: number;
  progressY: number;
  scoreEstimate: number;
  finished: boolean;
}

export interface GradeEvent {
  grade: TimingGrade;
  gateIndex: number;
  combo: number;
  scoreDelta: number;
  totalScore: number;
  x: number;
  y: number;
}

export interface EngineCallbacks {
  onStateChange?: (state: GameState, prevState: GameState) => void;
  onScoreChange?: (
    score: number,
    combo: number,
    gatesCleared: number,
    rivalDelta?: number
  ) => void;
  onGrade?: (event: GradeEvent) => void;
  onDash?: (targetX: number, fromX: number) => void;
  onRunStart?: (seed: string, mode: GameMode) => void;
  onReviveOffer?: (summary: RunSummary) => void;
  onRunEnd?: (summary: RunSummary) => void;
}

// --- M4 Monetization & M3 Share Hooks ---
export interface AdResult {
  completed: boolean;
  placement: AdPlacement;
  rewardGranted: boolean;
}

export interface PurchaseResult {
  success: boolean;
  skuId: SkuId;
  entitlements: EntitlementState;
  message?: string;
}

export interface MonetizationHooks {
  isSandbox: () => boolean;
  getEntitlements: () => EntitlementState;
  canOfferRewardedRevive: () => boolean;
  requestAd: (placement: AdPlacement) => Promise<AdResult>;
  consumeReviveToken: () => boolean;
  openShop?: () => void;
  purchaseSku?: (skuId: SkuId) => Promise<PurchaseResult>;
  shouldShowInterstitial?: () => boolean;
}

export interface ShareHooks {
  buildEmojiSummary?: (summary: RunSummary, dailyNumber?: number) => string;
  shareChallenge?: (
    summary: RunSummary
  ) => Promise<{ shared: boolean; method: 'clipboard' | 'webshare' | 'stub'; url?: string }>;
  shareCard?: (
    summary: RunSummary
  ) => Promise<{ shared: boolean; method: 'webshare' | 'download' | 'stub' }>;
  openRivals?: () => void;
}
