import type { RivalGhostPayload, RunSummary } from '../contracts/types.ts';
import { decodeDuelPayload, encodeDuelPayload } from '../prng/launchParams.ts';

export const MAX_CHECKPOINTS = 1200;
export const MAX_RIVAL_NAME_LEN = 24;
export const MAX_SEED_LEN = 64;
export const MAX_RIVAL_SCORE = 10_000_000;
export const MAX_CHECKPOINT_VALUE = 100_000;

const CONTROL_BIDI_HTML_RE = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069<>&"'`]/g;
const SEED_STRIP_RE = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069<>]/g;

export function sanitizeRivalName(name: string): string {
  const cleaned = String(name ?? '')
    .replace(CONTROL_BIDI_HTML_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_RIVAL_NAME_LEN);
  return cleaned.length > 0 ? cleaned : 'Challenger';
}

export function sanitizeSeed(seed: string): string {
  const cleaned = String(seed ?? '')
    .replace(SEED_STRIP_RE, '')
    .trim()
    .slice(0, MAX_SEED_LEN);
  return cleaned.length > 0 ? cleaned : 'classic-1';
}

export function buildDuelPayload(
  summary: Pick<RunSummary, 'seed' | 'score' | 'checkpoints'>,
  rivalName: string = 'Challenger'
): RivalGhostPayload {
  const safeScore = Number.isFinite(summary.score)
    ? Math.max(0, Math.min(MAX_RIVAL_SCORE, Math.round(summary.score)))
    : 0;

  const safeCheckpoints = Array.isArray(summary.checkpoints)
    ? summary.checkpoints.slice(0, MAX_CHECKPOINTS).map((cp) => {
        if (typeof cp !== 'number' || !Number.isFinite(cp)) return 0;
        return Math.max(0, Math.min(MAX_CHECKPOINT_VALUE, Math.round(cp)));
      })
    : [];

  return {
    v: 1,
    seed: sanitizeSeed(summary.seed),
    rivalName: sanitizeRivalName(rivalName),
    rivalScore: safeScore,
    checkpoints: safeCheckpoints,
  };
}

export function encodeDuelUrl(baseUrl: string, payload: RivalGhostPayload): string {
  const encoded = encodeDuelPayload(payload);
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}duel=${encoded}`;
}

export { decodeDuelPayload, encodeDuelPayload };
