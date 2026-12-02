import type { GameMode, RivalGhostPayload } from '../contracts/types.ts';
import { getDailySeedInfo, type DailySeedInfo } from './dailySeed.ts';

const MAX_DUEL_RAW_LENGTH = 8192;
const MAX_RIVAL_SCORE = 10_000_000;
const MAX_CHECKPOINTS_LEN = 1200;
const MAX_CHECKPOINT_VALUE = 100_000;
const MAX_SEED_LENGTH = 64;
const MAX_RIVAL_NAME_LENGTH = 24;

const BASE64URL_RE = /^[A-Za-z0-9\-_]+={0,2}$/;
const UNSAFE_TEXT_RE = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069<>]/;
const SANITIZE_TEXT_GLOBAL_RE = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069<>]/g;

export interface LaunchParams {
  mode: GameMode;
  seed?: string;
  daily: DailySeedInfo;
  duel?: RivalGhostPayload;
  duelInvalid: boolean;
  forceSandbox: boolean;
}

function decodeBase64Url(input: string): string {
  if (!BASE64URL_RE.test(input)) {
    throw new Error('Invalid base64url characters');
  }
  if (input.includes('=') && input.length % 4 !== 0) {
    throw new Error('Invalid base64url padding');
  }
  const unpadded = input.replace(/=+$/g, '');
  if (unpadded.length === 0 || unpadded.length % 4 === 1) {
    throw new Error('Invalid base64url length');
  }

  const normalized = unpadded.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);

  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function hasForbiddenOwnKeys(obj: object): boolean {
  return (
    Object.hasOwn(obj, '__proto__') ||
    Object.hasOwn(obj, 'constructor') ||
    Object.hasOwn(obj, 'prototype')
  );
}

function sanitizeSeedParam(rawSeed: string | null): string | undefined {
  if (!rawSeed) return undefined;
  const cleaned = rawSeed.replace(SANITIZE_TEXT_GLOBAL_RE, '').trim().slice(0, MAX_SEED_LENGTH);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function encodeDuelPayload(payload: RivalGhostPayload): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeDuelPayload(raw: string): RivalGhostPayload | null {
  if (typeof raw !== 'string') return null;
  const trimmedRaw = raw.trim();
  if (!trimmedRaw || trimmedRaw.length > MAX_DUEL_RAW_LENGTH) return null;

  try {
    const json = decodeBase64Url(trimmedRaw);
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (hasForbiddenOwnKeys(parsed)) return null;

    const record = parsed as Record<string, unknown>;
    if (
      !Object.hasOwn(record, 'v') ||
      !Object.hasOwn(record, 'seed') ||
      !Object.hasOwn(record, 'rivalName') ||
      !Object.hasOwn(record, 'rivalScore') ||
      !Object.hasOwn(record, 'checkpoints')
    ) {
      return null;
    }

    if (record.v !== 1) return null;
    if (typeof record.seed !== 'string' || UNSAFE_TEXT_RE.test(record.seed)) return null;
    const cleanSeed = record.seed.trim().slice(0, MAX_SEED_LENGTH);
    if (cleanSeed.length === 0) return null;

    if (typeof record.rivalName !== 'string' || UNSAFE_TEXT_RE.test(record.rivalName)) {
      return null;
    }
    const cleanRivalName = record.rivalName.trim().slice(0, MAX_RIVAL_NAME_LENGTH);
    if (cleanRivalName.length === 0) return null;

    if (
      typeof record.rivalScore !== 'number' ||
      !Number.isInteger(record.rivalScore) ||
      record.rivalScore < 0 ||
      record.rivalScore > MAX_RIVAL_SCORE
    ) {
      return null;
    }

    if (!Array.isArray(record.checkpoints) || record.checkpoints.length > MAX_CHECKPOINTS_LEN) {
      return null;
    }

    const checkpoints: number[] = [];
    for (const cp of record.checkpoints) {
      if (
        typeof cp !== 'number' ||
        !Number.isInteger(cp) ||
        cp < 0 ||
        cp > MAX_CHECKPOINT_VALUE
      ) {
        return null;
      }
      checkpoints.push(cp);
    }

    return {
      v: 1,
      seed: cleanSeed,
      rivalName: cleanRivalName,
      rivalScore: record.rivalScore,
      checkpoints,
    };
  } catch {
    return null;
  }
}

export function parseLaunchParams(search: string, now: Date = new Date()): LaunchParams {
  const normalizedSearch = search.startsWith('?') ? search : `?${search}`;
  const params = new URLSearchParams(normalizedSearch);
  const daily = getDailySeedInfo(now);
  const forceSandbox = params.get('monetization') === 'sandbox';

  const rawDuel = params.get('duel');
  let duel: RivalGhostPayload | undefined;
  let duelInvalid = false;

  if (rawDuel !== null && rawDuel.trim().length > 0) {
    const decoded = decodeDuelPayload(rawDuel);
    if (decoded) {
      duel = decoded;
    } else {
      duelInvalid = true;
    }
  }

  if (duel) {
    return {
      mode: 'duel',
      seed: duel.seed,
      daily,
      duel,
      duelInvalid: false,
      forceSandbox,
    };
  }

  if (params.get('mode') === 'daily') {
    return {
      mode: 'daily',
      seed: daily.seed,
      daily,
      duelInvalid,
      forceSandbox,
    };
  }

  const sanitizedSeed = sanitizeSeedParam(params.get('seed'));
  if (sanitizedSeed) {
    return {
      mode: 'classic',
      seed: sanitizedSeed,
      daily,
      duelInvalid,
      forceSandbox,
    };
  }

  return {
    mode: 'classic',
    seed: undefined,
    daily,
    duelInvalid,
    forceSandbox,
  };
}
