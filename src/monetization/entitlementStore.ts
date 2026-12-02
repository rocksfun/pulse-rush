import {
  DEFAULT_ENTITLEMENT_STATE,
  type EntitlementState,
  type SkuId,
} from '../contracts/index.ts';
import { hmacSha256Hex, timingSafeEqual } from './hmacSha256.ts';

export const ENTITLEMENT_STORAGE_KEY = 'pulse_rush_entitlements_v1';
export const CLIENT_ID_STORAGE_KEY = 'pulse_rush_client_id_v1';

const DEFAULT_SANDBOX_HMAC_SECRET = 'pulse-rush-entitlement-hmac-v1-8f2a9c4e';
const MAX_REVIVE_TOKENS = 100_000;
const SKIN_ID_RE = /^[a-z0-9\-_]{1,32}$/i;

function getDefaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage
      ? window.localStorage
      : null;
  } catch {
    return null;
  }
}

function hasForbiddenOwnKeys(obj: object): boolean {
  return (
    Object.hasOwn(obj, '__proto__') ||
    Object.hasOwn(obj, 'constructor') ||
    Object.hasOwn(obj, 'prototype')
  );
}

export function canonicalEntitlementPayload(
  state: Omit<EntitlementState, 'signature'>
): string {
  return JSON.stringify({
    adFree: state.adFree,
    rivalPro: state.rivalPro,
    seasonPass: state.seasonPass,
    reviveTokens: state.reviveTokens,
    unlockedSkins: state.unlockedSkins,
    activeSkin: state.activeSkin,
  });
}

export function signEntitlementState(
  state: Omit<EntitlementState, 'signature'>,
  secret: string = DEFAULT_SANDBOX_HMAC_SECRET
): EntitlementState {
  const payload = canonicalEntitlementPayload(state);
  const signature = hmacSha256Hex(secret, payload);
  return {
    adFree: state.adFree,
    rivalPro: state.rivalPro,
    seasonPass: state.seasonPass,
    reviveTokens: state.reviveTokens,
    unlockedSkins: [...state.unlockedSkins],
    activeSkin: state.activeSkin,
    signature,
  };
}

export function verifyEntitlementSignature(
  state: EntitlementState,
  secret: string = DEFAULT_SANDBOX_HMAC_SECRET
): boolean {
  if (typeof state.signature !== 'string' || state.signature.trim().length === 0) {
    return false;
  }
  const expected = hmacSha256Hex(
    secret,
    canonicalEntitlementPayload({
      adFree: state.adFree,
      rivalPro: state.rivalPro,
      seasonPass: state.seasonPass,
      reviveTokens: state.reviveTokens,
      unlockedSkins: state.unlockedSkins,
      activeSkin: state.activeSkin,
    })
  );
  return timingSafeEqual(state.signature, expected);
}

export function getOrCreateClientId(
  storage: Storage | null = getDefaultStorage()
): string {
  try {
    const existing = storage?.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && /^[a-z0-9\-_]{8,64}$/i.test(existing)) {
      return existing;
    }
  } catch {
    // Fallback below
  }

  let generated = '';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    generated = crypto.randomUUID();
  } else {
    generated = `pr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  try {
    storage?.setItem(CLIENT_ID_STORAGE_KEY, generated);
  } catch {
    // Ignore storage write errors
  }
  return generated;
}

export interface EntitlementStoreOptions {
  storage?: Storage | null;
  hmacSecret?: string;
}

export class EntitlementStore {
  private readonly storage: Storage | null;
  private readonly hmacSecret: string;
  private state: EntitlementState;

  constructor(options: EntitlementStoreOptions = {}) {
    this.storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    this.hmacSecret = options.hmacSecret ?? DEFAULT_SANDBOX_HMAC_SECRET;
    this.state = this.load();
  }

  public getState(): EntitlementState {
    return {
      ...this.state,
      unlockedSkins: [...this.state.unlockedSkins],
    };
  }

  public load(): EntitlementState {
    const cleanDefault = this.createSignedDefault();
    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(ENTITLEMENT_STORAGE_KEY) ?? null;
    } catch {
      this.state = cleanDefault;
      return this.getState();
    }

    if (!raw) {
      this.state = cleanDefault;
      return this.getState();
    }

    const validated = this.parseAndVerify(raw);
    if (!validated) {
      this.purgeAndPersist(cleanDefault);
      this.state = cleanDefault;
      return this.getState();
    }

    this.state = validated;
    return this.getState();
  }

  public reset(): EntitlementState {
    const cleanDefault = this.createSignedDefault();
    this.purgeAndPersist(cleanDefault);
    this.state = cleanDefault;
    return this.getState();
  }

  public applyPurchase(skuId: SkuId): EntitlementState {
    const current = this.state;
    const skins = new Set(current.unlockedSkins);
    let adFree = current.adFree;
    let rivalPro = current.rivalPro;
    let seasonPass = current.seasonPass;
    let reviveTokens = current.reviveTokens;
    let activeSkin = current.activeSkin;

    switch (skuId) {
      case 'ad_free_pass':
        adFree = true;
        break;
      case 'rival_pro_bundle':
        adFree = true;
        rivalPro = true;
        skins.add('pro-ghost');
        activeSkin = 'pro-ghost';
        break;
      case 'season_pass':
        adFree = true;
        seasonPass = true;
        skins.add('neon-prism');
        activeSkin = 'neon-prism';
        break;
      case 'revive_tokens_15':
        reviveTokens = Math.min(MAX_REVIVE_TOKENS, reviveTokens + 15);
        break;
    }

    const signed = signEntitlementState(
      {
        adFree,
        rivalPro,
        seasonPass,
        reviveTokens,
        unlockedSkins: Array.from(skins),
        activeSkin,
      },
      this.hmacSecret
    );

    this.state = signed;
    this.persist(signed);
    return this.getState();
  }

  public applyServerEntitlements(
    incoming: Partial<Omit<EntitlementState, 'signature'>>
  ): EntitlementState {
    const skins = Array.isArray(incoming.unlockedSkins)
      ? incoming.unlockedSkins.filter(
          (s): s is string => typeof s === 'string' && SKIN_ID_RE.test(s)
        )
      : [...DEFAULT_ENTITLEMENT_STATE.unlockedSkins];
    if (!skins.includes('pulse-cyan')) {
      skins.unshift('pulse-cyan');
    }
    const activeSkin =
      typeof incoming.activeSkin === 'string' && skins.includes(incoming.activeSkin)
        ? incoming.activeSkin
        : skins[0]!;
    const reviveTokens =
      typeof incoming.reviveTokens === 'number' &&
      Number.isInteger(incoming.reviveTokens) &&
      incoming.reviveTokens >= 0
        ? Math.min(MAX_REVIVE_TOKENS, incoming.reviveTokens)
        : 0;

    const signed = signEntitlementState(
      {
        adFree: Boolean(incoming.adFree),
        rivalPro: Boolean(incoming.rivalPro),
        seasonPass: Boolean(incoming.seasonPass),
        reviveTokens,
        unlockedSkins: Array.from(new Set(skins)),
        activeSkin,
      },
      this.hmacSecret
    );
    this.state = signed;
    this.persist(signed);
    return this.getState();
  }

  public consumeReviveToken(): boolean {
    if (this.state.reviveTokens <= 0) {
      return false;
    }
    const signed = signEntitlementState(
      {
        adFree: this.state.adFree,
        rivalPro: this.state.rivalPro,
        seasonPass: this.state.seasonPass,
        reviveTokens: this.state.reviveTokens - 1,
        unlockedSkins: [...this.state.unlockedSkins],
        activeSkin: this.state.activeSkin,
      },
      this.hmacSecret
    );
    this.state = signed;
    this.persist(signed);
    return true;
  }

  public setActiveSkin(skinId: string): boolean {
    if (!this.state.unlockedSkins.includes(skinId)) {
      return false;
    }
    const signed = signEntitlementState(
      {
        adFree: this.state.adFree,
        rivalPro: this.state.rivalPro,
        seasonPass: this.state.seasonPass,
        reviveTokens: this.state.reviveTokens,
        unlockedSkins: [...this.state.unlockedSkins],
        activeSkin: skinId,
      },
      this.hmacSecret
    );
    this.state = signed;
    this.persist(signed);
    return true;
  }

  private createSignedDefault(): EntitlementState {
    return signEntitlementState(
      {
        adFree: DEFAULT_ENTITLEMENT_STATE.adFree,
        rivalPro: DEFAULT_ENTITLEMENT_STATE.rivalPro,
        seasonPass: DEFAULT_ENTITLEMENT_STATE.seasonPass,
        reviveTokens: DEFAULT_ENTITLEMENT_STATE.reviveTokens,
        unlockedSkins: [...DEFAULT_ENTITLEMENT_STATE.unlockedSkins],
        activeSkin: DEFAULT_ENTITLEMENT_STATE.activeSkin,
      },
      this.hmacSecret
    );
  }

  private parseAndVerify(raw: string): EntitlementState | null {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        hasForbiddenOwnKeys(parsed)
      ) {
        return null;
      }

      const r = parsed as Record<string, unknown>;
      if (
        typeof r.adFree !== 'boolean' ||
        typeof r.rivalPro !== 'boolean' ||
        typeof r.seasonPass !== 'boolean' ||
        typeof r.reviveTokens !== 'number' ||
        !Number.isInteger(r.reviveTokens) ||
        r.reviveTokens < 0 ||
        r.reviveTokens > MAX_REVIVE_TOKENS ||
        !Array.isArray(r.unlockedSkins) ||
        r.unlockedSkins.length === 0 ||
        typeof r.activeSkin !== 'string' ||
        typeof r.signature !== 'string'
      ) {
        return null;
      }

      const skins: string[] = [];
      for (const s of r.unlockedSkins) {
        if (typeof s !== 'string' || !SKIN_ID_RE.test(s)) {
          return null;
        }
        skins.push(s);
      }

      if (!skins.includes(r.activeSkin)) {
        return null;
      }

      const candidate: EntitlementState = {
        adFree: r.adFree,
        rivalPro: r.rivalPro,
        seasonPass: r.seasonPass,
        reviveTokens: r.reviveTokens,
        unlockedSkins: skins,
        activeSkin: r.activeSkin,
        signature: r.signature,
      };

      if (!verifyEntitlementSignature(candidate, this.hmacSecret)) {
        return null;
      }

      return candidate;
    } catch {
      return null;
    }
  }

  private persist(state: EntitlementState): void {
    try {
      this.storage?.setItem(ENTITLEMENT_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }

  private purgeAndPersist(cleanDefault: EntitlementState): void {
    try {
      this.storage?.removeItem(ENTITLEMENT_STORAGE_KEY);
      this.storage?.setItem(ENTITLEMENT_STORAGE_KEY, JSON.stringify(cleanDefault));
    } catch {
      // Ignore storage errors
    }
  }
}
