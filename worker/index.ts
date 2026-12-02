import type { EntitlementState, RivalGhostPayload, SkuId } from '../src/contracts/types.ts';
import {
  signWorkerEntitlements,
  verifyStripeWebhookSignature,
} from './crypto.ts';
import type {
  D1Database,
  ExecutionContext,
  WorkerDeps,
  WorkerEnv,
} from './types.ts';

const SKU_META: Record<
  SkuId,
  { name: string; amountCents: number; starsPrice: number }
> = {
  ad_free_pass: { name: 'PULSE RUSH — Ad-Free Pass', amountCents: 499, starsPrice: 250 },
  rival_pro_bundle: { name: 'PULSE RUSH — Rival Pro Bundle', amountCents: 799, starsPrice: 400 },
  season_pass: { name: 'PULSE RUSH — Season Pass', amountCents: 999, starsPrice: 500 },
  revive_tokens_15: { name: 'PULSE RUSH — Revive Tokens (15x)', amountCents: 499, starsPrice: 250 },
};

const VALID_TELEMETRY_EVENTS = new Set([
  'run_start',
  'run_end',
  'share_click',
  'duel_accept',
  'ad_offer',
  'ad_complete',
  'checkout_start',
  'iap_success',
]);

const SANITIZE_TEXT_RE =
  /[\u0000-\u001F\u007F\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069<>]/g;

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(SANITIZE_TEXT_RE, '').trim().slice(0, maxLen);
}

export function isValidUtcDateKey(dateKey: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.toISOString().slice(0, 10) === dateKey;
}

function getTodayUtcDateKey(nowSec: number): string {
  return new Date(nowSec * 1000).toISOString().slice(0, 10);
}

function isSkuId(val: unknown): val is SkuId {
  return typeof val === 'string' && Object.hasOwn(SKU_META, val);
}

function resolveCorsHeaders(
  request: Request,
  env: WorkerEnv
): { headers: Record<string, string>; allowed: boolean } {
  const allowConfig = (env.ALLOWED_ORIGIN ?? '*').trim();
  const origin = request.headers.get('Origin');

  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Stripe-Signature',
    'Access-Control-Max-Age': '86400',
  };

  if (!allowConfig || allowConfig === '*') {
    return {
      headers: { ...base, 'Access-Control-Allow-Origin': '*' },
      allowed: true,
    };
  }

  const allowList = allowConfig
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (origin && allowList.includes(origin)) {
    return {
      headers: {
        ...base,
        'Access-Control-Allow-Origin': origin,
        Vary: 'Origin',
      },
      allowed: true,
    };
  }

  return {
    headers: { Vary: 'Origin' },
    allowed: !origin,
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

const MAX_WEBHOOK_BYTES = 131_072;

function hasUnsafeKeys(value: unknown, depth = 0): boolean {
  if (depth > 8 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeKeys(item, depth + 1));
  }
  if (
    Object.hasOwn(value, '__proto__') ||
    Object.hasOwn(value, 'constructor') ||
    Object.hasOwn(value, 'prototype')
  ) {
    return true;
  }
  for (const val of Object.values(value as Record<string, unknown>)) {
    if (hasUnsafeKeys(val, depth + 1)) return true;
  }
  return false;
}

function stripUnsafeKeys(value: unknown, depth = 0): unknown {
  if (depth > 8) return undefined;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUnsafeKeys(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const cleanVal = stripUnsafeKeys(v, depth + 1);
      if (cleanVal !== undefined) {
        out[k] = cleanVal;
      }
    }
    return out;
  }
  return undefined;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    if (
      Object.hasOwn(parsed, '__proto__') ||
      Object.hasOwn(parsed, 'constructor') ||
      Object.hasOwn(parsed, 'prototype')
    ) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function generateShortId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out.slice(0, 10);
}

async function loadEntitlementsFromDb(
  db: D1Database | undefined,
  clientId: string,
  hmacSecret: string
): Promise<EntitlementState> {
  let adFree = false;
  let rivalPro = false;
  let seasonPass = false;
  let reviveTokens = 0;
  let unlockedSkins = ['pulse-cyan'];
  let activeSkin = 'pulse-cyan';

  if (db) {
    const row = await db
      .prepare(
        'SELECT ad_free, rival_pro, season_pass, revive_tokens, unlocked_skins_json, active_skin FROM entitlements WHERE client_id = ?'
      )
      .bind(clientId)
      .first<{
        ad_free: number;
        rival_pro: number;
        season_pass: number;
        revive_tokens: number;
        unlocked_skins_json: string;
        active_skin: string;
      }>();

    if (row) {
      adFree = Boolean(row.ad_free);
      rivalPro = Boolean(row.rival_pro);
      seasonPass = Boolean(row.season_pass);
      reviveTokens = Math.max(0, Math.floor(Number(row.revive_tokens) || 0));
      try {
        const parsedSkins: unknown = JSON.parse(row.unlocked_skins_json);
        if (Array.isArray(parsedSkins) && parsedSkins.length > 0) {
          unlockedSkins = parsedSkins.filter((s): s is string => typeof s === 'string');
        }
      } catch {
        unlockedSkins = ['pulse-cyan'];
      }
      if (typeof row.active_skin === 'string' && unlockedSkins.includes(row.active_skin)) {
        activeSkin = row.active_skin;
      }
    }
  }

  return signWorkerEntitlements(
    {
      adFree,
      rivalPro,
      seasonPass,
      reviveTokens,
      unlockedSkins,
      activeSkin,
    },
    hmacSecret
  );
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  _ctx?: ExecutionContext,
  deps: WorkerDeps = {}
): Promise<Response> {
  const fetchFn = deps.fetchFn ?? fetch;
  const nowSec = deps.nowSec ? deps.nowSec() : Math.floor(Date.now() / 1000);
  const cors = resolveCorsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: cors.allowed ? 204 : 403,
      headers: cors.headers,
    });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/g, '') || '/';

  if (path === '/api/health' && request.method === 'GET') {
    let d1Status: 'ok' | 'unavailable' = 'unavailable';
    if (env.DB) {
      try {
        await env.DB.prepare('SELECT 1 AS ok').first();
        d1Status = 'ok';
      } catch {
        d1Status = 'unavailable';
      }
    }
    return jsonResponse(
      {
        ok: true,
        d1: d1Status,
        mode: env.MONETIZATION_MODE ?? 'sandbox',
      },
      200,
      cors.headers
    );
  }

  if (path === '/api/leaderboard') {
    if (request.method === 'GET') {
      const dateParam = url.searchParams.get('date') ?? getTodayUtcDateKey(nowSec);
      if (!isValidUtcDateKey(dateParam)) {
        return jsonResponse({ ok: false, error: 'Invalid date key' }, 400, cors.headers);
      }
      if (!env.DB) {
        return jsonResponse(
          { ok: true, dateKey: dateParam, entries: [] },
          200,
          cors.headers
        );
      }
      try {
        const res = await env.DB.prepare(
          'SELECT player_name, score FROM leaderboard WHERE date_key = ? ORDER BY score DESC, updated_at ASC LIMIT 20'
        )
          .bind(dateParam)
          .all<{ player_name: string; score: number }>();
        const entries = (res.results ?? []).map((row, idx) => ({
          rank: idx + 1,
          name: row.player_name,
          score: Number(row.score) || 0,
        }));
        return jsonResponse(
          { ok: true, dateKey: dateParam, entries },
          200,
          cors.headers
        );
      } catch {
        return jsonResponse({ ok: false, error: 'Database error' }, 503, cors.headers);
      }
    }

    if (request.method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) {
        return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, cors.headers);
      }
      const dateKey =
        typeof body.dateKey === 'string'
          ? body.dateKey
          : getTodayUtcDateKey(nowSec);
      const clientId = sanitizeText(body.clientId, 64);
      const playerName = sanitizeText(body.name, 24) || 'Racer';
      const score =
        typeof body.score === 'number' &&
        Number.isInteger(body.score) &&
        body.score >= 0 &&
        body.score <= 10_000_000
          ? body.score
          : null;

      if (!isValidUtcDateKey(dateKey) || !clientId || score === null) {
        return jsonResponse(
          { ok: false, error: 'Invalid leaderboard submission' },
          400,
          cors.headers
        );
      }

      if (!env.DB) {
        return jsonResponse({ ok: false, error: 'Database unavailable' }, 503, cors.headers);
      }

      try {
        await env.DB.prepare(
          `INSERT INTO leaderboard (date_key, client_id, player_name, score, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(date_key, client_id) DO UPDATE SET
             player_name = excluded.player_name,
             score = CASE WHEN excluded.score > leaderboard.score THEN excluded.score ELSE leaderboard.score END,
             updated_at = excluded.updated_at`
        )
          .bind(dateKey, clientId, playerName, score, nowSec, nowSec)
          .run();

        return jsonResponse({ ok: true, dateKey, score }, 200, cors.headers);
      } catch {
        return jsonResponse({ ok: false, error: 'Database error' }, 503, cors.headers);
      }
    }
  }

  if (path === '/api/duel') {
    if (request.method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) {
        return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, cors.headers);
      }
      const seed = sanitizeText(body.seed, 64);
      const rivalName = sanitizeText(body.rivalName, 24);
      const rivalScore =
        typeof body.rivalScore === 'number' &&
        Number.isInteger(body.rivalScore) &&
        body.rivalScore >= 0 &&
        body.rivalScore <= 10_000_000
          ? body.rivalScore
          : null;
      const rawCheckpoints = body.checkpoints;
      const checkpointsValid =
        Array.isArray(rawCheckpoints) &&
        rawCheckpoints.length <= 1200 &&
        rawCheckpoints.every(
          (n): n is number =>
            typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100_000
        );

      if (
        body.v !== 1 ||
        !seed ||
        !rivalName ||
        rivalScore === null ||
        !checkpointsValid
      ) {
        return jsonResponse({ ok: false, error: 'Invalid duel payload' }, 400, cors.headers);
      }
      if (!env.DB) {
        return jsonResponse({ ok: false, error: 'Database unavailable' }, 503, cors.headers);
      }

      const checkpoints = [...(rawCheckpoints as number[])];
      const id = generateShortId();
      const payload: RivalGhostPayload = {
        v: 1,
        seed,
        rivalName,
        rivalScore,
        checkpoints,
      };

      try {
        await env.DB.prepare(
          'INSERT INTO duels (id, seed, rival_name, rival_score, checkpoints_json, accepts, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
        )
          .bind(id, seed, rivalName, rivalScore, JSON.stringify(checkpoints), nowSec)
          .run();

        return jsonResponse({ ok: true, id, payload }, 201, cors.headers);
      } catch {
        return jsonResponse({ ok: false, error: 'Database error' }, 503, cors.headers);
      }
    }

    if (request.method === 'GET') {
      const id = sanitizeText(url.searchParams.get('id'), 24);
      if (!id) {
        return jsonResponse({ ok: false, error: 'Missing duel id' }, 400, cors.headers);
      }
      if (!env.DB) {
        return jsonResponse({ ok: false, error: 'Database unavailable' }, 503, cors.headers);
      }

      try {
        const row = await env.DB.prepare(
          'SELECT id, seed, rival_name, rival_score, checkpoints_json, accepts FROM duels WHERE id = ?'
        )
          .bind(id)
          .first<{
            id: string;
            seed: string;
            rival_name: string;
            rival_score: number;
            checkpoints_json: string;
            accepts: number;
          }>();

        if (!row) {
          return jsonResponse({ ok: false, error: 'Duel not found' }, 404, cors.headers);
        }

        await env.DB.prepare('UPDATE duels SET accepts = accepts + 1 WHERE id = ?')
          .bind(id)
          .run();

        let checkpoints: number[] = [];
        try {
          const parsed: unknown = JSON.parse(row.checkpoints_json);
          if (Array.isArray(parsed)) {
            checkpoints = parsed
              .filter(
                (n): n is number =>
                  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100_000
              )
              .slice(0, 1200);
          }
        } catch {
          checkpoints = [];
        }

        const payload: RivalGhostPayload = {
          v: 1,
          seed: row.seed,
          rivalName: row.rival_name,
          rivalScore: Math.max(0, Math.floor(Number(row.rival_score) || 0)),
          checkpoints,
        };

        return jsonResponse(
          {
            ok: true,
            id: row.id,
            payload,
            accepts: (Number(row.accepts) || 0) + 1,
          },
          200,
          cors.headers
        );
      } catch {
        return jsonResponse({ ok: false, error: 'Database error' }, 503, cors.headers);
      }
    }
  }

  if (path === '/api/checkout' && request.method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, cors.headers);
    }
    const skuId = body.skuId;
    const clientId = sanitizeText(body.clientId, 64);
    if (!isSkuId(skuId) || !clientId) {
      return jsonResponse({ ok: false, error: 'Invalid skuId or clientId' }, 400, cors.headers);
    }
    if (!env.STRIPE_SECRET_KEY) {
      return jsonResponse({ ok: false, error: 'Stripe not configured' }, 503, cors.headers);
    }

    const sku = SKU_META[skuId];
    const allowConfig = (env.ALLOWED_ORIGIN ?? '*').trim();
    const allowList =
      allowConfig && allowConfig !== '*'
        ? allowConfig
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const reqOrigin = request.headers.get('Origin');
    let validReqOrigin: string | null = null;
    if (reqOrigin) {
      try {
        const parsedOrigin = new URL(reqOrigin);
        if (
          (parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:') &&
          parsedOrigin.origin === reqOrigin
        ) {
          validReqOrigin = parsedOrigin.origin;
        }
      } catch {
        validReqOrigin = null;
      }
    }
    const safeOrigin =
      allowList.length > 0
        ? validReqOrigin && allowList.includes(validReqOrigin)
          ? validReqOrigin
          : allowList[0]!
        : validReqOrigin ?? 'https://pulserush.gg';

    const isAllowedRedirectUrl = (rawUrl: unknown): rawUrl is string => {
      if (typeof rawUrl !== 'string') {
        return false;
      }
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return false;
        }
        if (allowList.length > 0) {
          return allowList.includes(parsed.origin);
        }
        return parsed.origin === safeOrigin;
      } catch {
        return false;
      }
    };

    const successUrl = isAllowedRedirectUrl(body.successUrl)
      ? body.successUrl
      : `${safeOrigin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}&sku=${skuId}`;
    const cancelUrl = isAllowedRedirectUrl(body.cancelUrl)
      ? body.cancelUrl
      : `${safeOrigin}/?checkout=cancel`;

    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.append('payment_method_types[]', 'card');
    form.append('payment_method_types[]', 'link');
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(sku.amountCents));
    form.set('line_items[0][price_data][product_data][name]', sku.name);
    form.set('line_items[0][quantity]', '1');
    form.set('client_reference_id', clientId);
    form.set('metadata[skuId]', skuId);
    form.set('metadata[clientId]', clientId);
    form.set('success_url', successUrl);
    form.set('cancel_url', cancelUrl);

    let stripeRes: Response;
    try {
      stripeRes = await fetchFn('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
    } catch {
      return jsonResponse(
        { ok: false, error: 'Stripe request failed' },
        502,
        cors.headers
      );
    }

    if (!stripeRes.ok) {
      return jsonResponse(
        { ok: false, error: 'Stripe session creation failed' },
        502,
        cors.headers
      );
    }

    let session: { id?: string; url?: string };
    try {
      const parsed: unknown = await stripeRes.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return jsonResponse(
          { ok: false, error: 'Invalid Stripe response' },
          502,
          cors.headers
        );
      }
      session = parsed as { id?: string; url?: string };
    } catch {
      return jsonResponse(
        { ok: false, error: 'Invalid Stripe response' },
        502,
        cors.headers
      );
    }
    return jsonResponse(
      { ok: true, sessionId: session.id ?? '', url: session.url ?? '' },
      200,
      cors.headers
    );
  }

  if (path === '/api/webhook' && request.method === 'POST') {
    if (!env.STRIPE_WEBHOOK_SECRET) {
      return jsonResponse({ ok: false, error: 'Webhook secret missing' }, 503, cors.headers);
    }
    const contentLen = Number(request.headers.get('Content-Length') ?? '0');
    if (Number.isFinite(contentLen) && contentLen > MAX_WEBHOOK_BYTES) {
      return jsonResponse({ ok: false, error: 'Payload too large' }, 413, cors.headers);
    }
    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return jsonResponse({ ok: false, error: 'Malformed body' }, 400, cors.headers);
    }
    if (rawBody.length > MAX_WEBHOOK_BYTES) {
      return jsonResponse({ ok: false, error: 'Payload too large' }, 413, cors.headers);
    }
    const sigHeader = request.headers.get('Stripe-Signature');
    const valid = await verifyStripeWebhookSignature(
      rawBody,
      sigHeader,
      env.STRIPE_WEBHOOK_SECRET,
      nowSec
    );
    if (!valid) {
      return jsonResponse({ ok: false, error: 'Invalid Stripe signature' }, 400, cors.headers);
    }

    let event: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasUnsafeKeys(parsed)) {
        return jsonResponse({ ok: false, error: 'Invalid event payload' }, 400, cors.headers);
      }
      event = parsed as Record<string, unknown>;
    } catch {
      return jsonResponse({ ok: false, error: 'Malformed JSON' }, 400, cors.headers);
    }

    if (event.type !== 'checkout.session.completed') {
      return jsonResponse({ ok: true, received: true }, 200, cors.headers);
    }

    const dataObj = (event.data as Record<string, unknown> | undefined)?.object as
      | Record<string, unknown>
      | undefined;
    const sessionId = sanitizeText(dataObj?.id, 128);
    const metadata = (dataObj?.metadata as Record<string, unknown> | undefined) ?? {};
    const skuId = metadata.skuId;
    const clientId =
      sanitizeText(metadata.clientId, 64) ||
      sanitizeText(dataObj?.client_reference_id, 64);

    if (!sessionId || !isSkuId(skuId) || !clientId) {
      return jsonResponse({ ok: false, error: 'Incomplete session metadata' }, 400, cors.headers);
    }

    if (!env.DB) {
      return jsonResponse({ ok: false, error: 'Database unavailable' }, 503, cors.headers);
    }

    try {
      const existingPurchase = await env.DB.prepare(
        'SELECT stripe_session_id FROM purchases WHERE stripe_session_id = ?'
      )
        .bind(sessionId)
        .first<{ stripe_session_id: string }>();

      const hmacSecret = env.ENTITLEMENT_HMAC_SECRET || 'pulse-rush-worker-hmac-secret';

      if (existingPurchase) {
        const entitlements = await loadEntitlementsFromDb(env.DB, clientId, hmacSecret);
        return jsonResponse(
          { ok: true, received: true, duplicate: true, entitlements },
          200,
          cors.headers
        );
      }

      const current = await loadEntitlementsFromDb(env.DB, clientId, hmacSecret);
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
          reviveTokens = Math.min(100_000, reviveTokens + 15);
          break;
      }

      const nextEntitlements = await signWorkerEntitlements(
        {
          adFree,
          rivalPro,
          seasonPass,
          reviveTokens,
          unlockedSkins: Array.from(skins),
          activeSkin,
        },
        hmacSecret
      );

      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO purchases (stripe_session_id, client_id, sku_id, amount_cents, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).bind(
          sessionId,
          clientId,
          skuId,
          SKU_META[skuId].amountCents,
          'completed',
          nowSec
        ),
        env.DB.prepare(
          `INSERT INTO entitlements (client_id, ad_free, rival_pro, season_pass, revive_tokens, unlocked_skins_json, active_skin, signature, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(client_id) DO UPDATE SET
             ad_free = excluded.ad_free,
             rival_pro = excluded.rival_pro,
             season_pass = excluded.season_pass,
             revive_tokens = excluded.revive_tokens,
             unlocked_skins_json = excluded.unlocked_skins_json,
             active_skin = excluded.active_skin,
             signature = excluded.signature,
             updated_at = excluded.updated_at`
        ).bind(
          clientId,
          nextEntitlements.adFree ? 1 : 0,
          nextEntitlements.rivalPro ? 1 : 0,
          nextEntitlements.seasonPass ? 1 : 0,
          nextEntitlements.reviveTokens,
          JSON.stringify(nextEntitlements.unlockedSkins),
          nextEntitlements.activeSkin,
          nextEntitlements.signature,
          nowSec
        ),
      ]);

      return jsonResponse(
        { ok: true, received: true, entitlements: nextEntitlements },
        200,
        cors.headers
      );
    } catch {
      return jsonResponse({ ok: false, error: 'Database error' }, 503, cors.headers);
    }
  }

  if (path === '/api/entitlements' && request.method === 'GET') {
    const clientId = sanitizeText(url.searchParams.get('clientId'), 64);
    if (!clientId) {
      return jsonResponse({ ok: false, error: 'Missing clientId' }, 400, cors.headers);
    }
    const hmacSecret = env.ENTITLEMENT_HMAC_SECRET || 'pulse-rush-worker-hmac-secret';
    try {
      const entitlements = await loadEntitlementsFromDb(env.DB, clientId, hmacSecret);
      return jsonResponse({ ok: true, entitlements }, 200, cors.headers);
    } catch {
      return jsonResponse({ ok: false, error: 'Database error' }, 503, cors.headers);
    }
  }

  if (path === '/api/events' && request.method === 'POST') {
    const body = await readJsonBody(request);
    if (!body || !Array.isArray(body.events)) {
      return jsonResponse({ ok: false, error: 'Missing events array' }, 400, cors.headers);
    }
    const rawEvents = body.events.slice(0, 50);
    if (rawEvents.length === 0) {
      return jsonResponse({ ok: true, accepted: 0 }, 200, cors.headers);
    }

    try {
      const statements = [];
      let accepted = 0;

      for (const item of rawEvents) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const ev = item as Record<string, unknown>;
        const eventName = typeof ev.event === 'string' ? ev.event : '';
        if (!VALID_TELEMETRY_EVENTS.has(eventName)) continue;

        const clientId = sanitizeText(ev.clientId, 64) || 'anon';
        const sessionId = sanitizeText(ev.sessionId, 64) || 'sess';
        const mode = sanitizeText(ev.mode, 24) || null;
        let propsJson: string | null = null;
        if (ev.props && typeof ev.props === 'object' && !Array.isArray(ev.props)) {
          const cleanProps = stripUnsafeKeys(ev.props);
          if (cleanProps && typeof cleanProps === 'object' && !Array.isArray(cleanProps)) {
            const serialized = JSON.stringify(cleanProps);
            if (serialized.length <= 1024) {
              propsJson = serialized;
            } else {
              let previewLen = 950;
              let candidate = JSON.stringify({
                truncated: true,
                preview: serialized.slice(0, previewLen),
              });
              while (candidate.length > 1024 && previewLen > 0) {
                previewLen = Math.floor(previewLen / 2);
                candidate = JSON.stringify({
                  truncated: true,
                  preview: serialized.slice(0, previewLen),
                });
              }
              propsJson = candidate;
            }
          }
        }

        accepted += 1;
        if (env.DB) {
          statements.push(
            env.DB.prepare(
              'INSERT INTO telemetry_events (event, client_id, session_id, mode, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
            ).bind(eventName, clientId, sessionId, mode, propsJson, nowSec)
          );
        }
      }

      if (env.DB && statements.length > 0) {
        await env.DB.batch(statements);
      }

      return jsonResponse({ ok: true, accepted }, 200, cors.headers);
    } catch {
      return jsonResponse({ ok: false, error: 'Database error' }, 503, cors.headers);
    }
  }

  if (path === '/api/telegram/invoice' && request.method === 'POST') {
    if (!env.TELEGRAM_BOT_TOKEN) {
      return jsonResponse(
        { ok: false, error: 'Telegram bot token not configured' },
        503,
        cors.headers
      );
    }
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, cors.headers);
    }
    const skuId = body.skuId;
    const clientId = sanitizeText(body.clientId, 64);
    if (!isSkuId(skuId) || !clientId) {
      return jsonResponse({ ok: false, error: 'Invalid skuId or clientId' }, 400, cors.headers);
    }

    const sku = SKU_META[skuId];
    let tgRes: Response;
    try {
      tgRes = await fetchFn(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/createInvoiceLink`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: sku.name,
            description: `Unlock ${sku.name} in PULSE RUSH`,
            payload: JSON.stringify({ skuId, clientId }),
            provider_token: env.TELEGRAM_PAYMENT_PROVIDER_TOKEN ?? '',
            currency: 'XTR',
            prices: [{ label: sku.name, amount: sku.starsPrice }],
          }),
        }
      );
    } catch {
      return jsonResponse(
        { ok: false, error: 'Telegram request failed' },
        502,
        cors.headers
      );
    }

    if (!tgRes.ok) {
      return jsonResponse(
        { ok: false, error: 'Telegram invoice creation failed' },
        502,
        cors.headers
      );
    }

    let tgJson: { ok?: boolean; result?: unknown };
    try {
      const parsed: unknown = await tgRes.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return jsonResponse(
          { ok: false, error: 'Invalid Telegram response' },
          502,
          cors.headers
        );
      }
      tgJson = parsed as { ok?: boolean; result?: unknown };
    } catch {
      return jsonResponse(
        { ok: false, error: 'Invalid Telegram response' },
        502,
        cors.headers
      );
    }

    if (!tgJson.ok || typeof tgJson.result !== 'string' || !tgJson.result) {
      return jsonResponse(
        { ok: false, error: 'Telegram invoice creation failed' },
        502,
        cors.headers
      );
    }

    return jsonResponse(
      { ok: true, invoiceUrl: tgJson.result },
      200,
      cors.headers
    );
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404, cors.headers);
}

export default {
  fetch: handleRequest,
};
