import type { EntitlementState } from '../src/contracts/types.ts';

const utf8 = new TextEncoder();

export function timingSafeEqualHex(a: string, b: string): boolean {
  const normA = a.toLowerCase();
  const normB = b.toLowerCase();
  const maxLen = Math.max(normA.length, normB.length);
  let diff = normA.length ^ normB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < normA.length ? normA.charCodeAt(i) : 0;
    const cb = i < normB.length ? normB.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

export async function hmacSha256HexAsync(
  secret: string,
  message: string
): Promise<string> {
  const keyBytes = utf8.encode(secret);
  const msgBytes = utf8.encode(message);
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, msgBytes.buffer as ArrayBuffer);
  const bytes = new Uint8Array(sig);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function canonicalEntitlementJson(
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

export async function signWorkerEntitlements(
  state: Omit<EntitlementState, 'signature'>,
  secret: string
): Promise<EntitlementState> {
  const signature = await hmacSha256HexAsync(
    secret,
    canonicalEntitlementJson(state)
  );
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

export async function verifyWorkerEntitlements(
  state: EntitlementState,
  secret: string
): Promise<boolean> {
  if (!state.signature || typeof state.signature !== 'string') return false;
  const expected = await hmacSha256HexAsync(
    secret,
    canonicalEntitlementJson({
      adFree: state.adFree,
      rivalPro: state.rivalPro,
      seasonPass: state.seasonPass,
      reviveTokens: state.reviveTokens,
      unlockedSkins: state.unlockedSkins,
      activeSkin: state.activeSkin,
    })
  );
  return timingSafeEqualHex(state.signature, expected);
}

export async function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  nowSec: number = Math.floor(Date.now() / 1000),
  toleranceSec = 300
): Promise<boolean> {
  if (!signatureHeader || !webhookSecret) return false;

  let timestamp = -1;
  const v1Sigs: string[] = [];

  for (const part of signatureHeader.split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === 't') {
      if (/^\d+$/.test(val)) {
        const parsed = Number.parseInt(val, 10);
        if (Number.isSafeInteger(parsed) && parsed > 0) {
          timestamp = parsed;
        }
      }
    } else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(val)) {
      v1Sigs.push(val);
    }
  }

  if (timestamp <= 0 || v1Sigs.length === 0) {
    return false;
  }
  if (Math.abs(nowSec - timestamp) > toleranceSec) {
    return false;
  }

  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = await hmacSha256HexAsync(webhookSecret, signedPayload);
  return v1Sigs.some((sig) => timingSafeEqualHex(sig, expected));
}
