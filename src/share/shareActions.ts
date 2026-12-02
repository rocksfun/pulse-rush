import type { RunSummary } from '../contracts/types.ts';
import { buildDuelPayload, encodeDuelPayload } from '../rival/ghostCodec.ts';
import {
  buildWordleEmojiSummary,
  type RivalShareContext,
} from './emojiSummary.ts';
import { buildAppUrl, type LocationLike } from './urlBuilder.ts';

export interface ShareChallengeOptions {
  playerName?: string;
  dailyNumber?: number;
  rivalContext?: RivalShareContext;
  location?: LocationLike;
  baseUrl?: string;
}

export interface ShareChallengeResult {
  shared: boolean;
  method: 'clipboard' | 'webshare';
  url: string;
  text: string;
}

export async function copyToClipboardWithFallback(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to textarea fallback
  }

  try {
    if (typeof document === 'undefined' || !document.body) {
      return false;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok =
      typeof document.execCommand === 'function'
        ? document.execCommand('copy')
        : false;
    textarea.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

export async function shareDuelChallenge(
  summary: RunSummary,
  options: ShareChallengeOptions = {}
): Promise<ShareChallengeResult> {
  const payload = buildDuelPayload(summary, options.playerName ?? 'Challenger');
  const encoded = encodeDuelPayload(payload);
  const url = buildAppUrl({ duel: encoded }, options.location, options.baseUrl);
  const text = buildWordleEmojiSummary(
    summary,
    options.dailyNumber,
    options.rivalContext,
    url
  );

  const copied = await copyToClipboardWithFallback(text);
  return {
    shared: copied,
    method: 'clipboard',
    url,
    text,
  };
}
