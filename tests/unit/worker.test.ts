import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  verifyStripeWebhookSignature,
  verifyWorkerEntitlements,
} from '../../worker/crypto.ts';
import { handleRequest, isValidUtcDateKey } from '../../worker/index.ts';
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  WorkerEnv,
} from '../../worker/types.ts';

function createMockD1(): {
  db: D1Database;
  events: Array<{ event: unknown; client_id: unknown; payload_json: unknown }>;
} {
  const leaderboard = new Map<
    string,
    { date_key: string; client_id: string; player_name: string; score: number; updated_at: number }
  >();
  const duels = new Map<
    string,
    {
      id: string;
      seed: string;
      rival_name: string;
      rival_score: number;
      checkpoints_json: string;
      accepts: number;
    }
  >();
  const entitlements = new Map<string, Record<string, unknown>>();
  const purchases = new Map<string, Record<string, unknown>>();
  const events: Array<{ event: unknown; client_id: unknown; payload_json: unknown }> = [];

  const execStmt = (query: string, args: unknown[]) => {
    const q = query.replace(/\s+/g, ' ').trim();

    if (q.startsWith('SELECT 1')) {
      return { results: [{ ok: 1 }], first: { ok: 1 } };
    }
    if (q.startsWith('SELECT player_name, score FROM leaderboard')) {
      const dateKey = String(args[0]);
      const rows = Array.from(leaderboard.values())
        .filter((r) => r.date_key === dateKey)
        .sort((a, b) => b.score - a.score || a.updated_at - b.updated_at)
        .slice(0, 20)
        .map((r) => ({ player_name: r.player_name, score: r.score }));
      return { results: rows, first: rows[0] ?? null };
    }
    if (q.startsWith('INSERT INTO leaderboard')) {
      const [date_key, client_id, player_name, score, , updated_at] = args as [
        string,
        string,
        string,
        number,
        number,
        number,
      ];
      const key = `${date_key}:${client_id}`;
      const prev = leaderboard.get(key);
      leaderboard.set(key, {
        date_key,
        client_id,
        player_name,
        score: prev ? Math.max(prev.score, score) : score,
        updated_at,
      });
      return { results: [], first: null };
    }
    if (q.startsWith('INSERT INTO duels')) {
      const [id, seed, rival_name, rival_score, checkpoints_json] = args as [
        string,
        string,
        string,
        number,
        string,
      ];
      duels.set(id, {
        id,
        seed,
        rival_name,
        rival_score,
        checkpoints_json,
        accepts: 0,
      });
      return { results: [], first: null };
    }
    if (q.startsWith('SELECT id, seed, rival_name')) {
      const found = duels.get(String(args[0]));
      const row = found ? { ...found } : null;
      return { results: row ? [row] : [], first: row };
    }
    if (q.startsWith('UPDATE duels SET accepts = accepts + 1')) {
      const row = duels.get(String(args[0]));
      if (row) row.accepts += 1;
      return { results: [], first: null };
    }
    if (q.startsWith('SELECT stripe_session_id FROM purchases')) {
      const row = purchases.get(String(args[0])) ?? null;
      return { results: row ? [row] : [], first: row };
    }
    if (q.startsWith('INSERT INTO purchases')) {
      const [stripe_session_id, client_id, sku_id, amount_cents, status, created_at] = args;
      purchases.set(String(stripe_session_id), {
        stripe_session_id,
        client_id,
        sku_id,
        amount_cents,
        status,
        created_at,
      });
      return { results: [], first: null };
    }
    if (q.startsWith('SELECT ad_free, rival_pro')) {
      const row = entitlements.get(String(args[0])) ?? null;
      return { results: row ? [row] : [], first: row };
    }
    if (q.startsWith('INSERT INTO entitlements')) {
      const [
        client_id,
        ad_free,
        rival_pro,
        season_pass,
        revive_tokens,
        unlocked_skins_json,
        active_skin,
        signature,
        updated_at,
      ] = args;
      entitlements.set(String(client_id), {
        client_id,
        ad_free,
        rival_pro,
        season_pass,
        revive_tokens,
        unlocked_skins_json,
        active_skin,
        signature,
        updated_at,
      });
      return { results: [], first: null };
    }
    if (q.startsWith('INSERT INTO telemetry_events')) {
      events.push({ event: args[0], client_id: args[1], payload_json: args[4] });
      return { results: [], first: null };
    }
    return { results: [], first: null };
  };

  const makeStmt = (query: string, args: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values);
    },
    async first<T>() {
      return (execStmt(query, args).first as T | null) ?? null;
    },
    async all<T>() {
      return {
        success: true,
        results: execStmt(query, args).results as T[],
      } as D1Result<T>;
    },
    async run() {
      execStmt(query, args);
      return { success: true };
    },
  });

  return {
    events,
    db: {
      prepare(query: string) {
        return makeStmt(query);
      },
      async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<Array<D1Result<T>>> {
        const out: Array<D1Result<T>> = [];
        for (const st of statements) {
          await st.run();
          out.push({ success: true } as D1Result<T>);
        }
        return out;
      },
    },
  };
}

describe('Cloudflare Worker API', () => {
  const baseEnvWithEvents = () => {
    const mock = createMockD1();
    const env: WorkerEnv = {
      DB: mock.db,
      ALLOWED_ORIGIN: 'https://pulserush.gg',
      MONETIZATION_MODE: 'live',
      STRIPE_SECRET_KEY: 'sk_test_123',
      STRIPE_WEBHOOK_SECRET: 'whsec_test_123',
      ENTITLEMENT_HMAC_SECRET: 'worker-hmac-secret-test',
    };
    return { env, events: mock.events };
  };
  const baseEnv = (): WorkerEnv => baseEnvWithEvents().env;

  it('handles /api/health and CORS preflight allowlist', async () => {
    const env = baseEnv();
    const okPreflight = await handleRequest(
      new Request('https://api.pulserush.gg/api/health', {
        method: 'OPTIONS',
        headers: { Origin: 'https://pulserush.gg' },
      }),
      env
    );
    expect(okPreflight.status).toBe(204);
    expect(okPreflight.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://pulserush.gg'
    );

    const badPreflight = await handleRequest(
      new Request('https://api.pulserush.gg/api/health', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      env
    );
    expect(badPreflight.status).toBe(403);

    const health = await handleRequest(
      new Request('https://api.pulserush.gg/api/health'),
      env
    );
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({
      ok: true,
      d1: 'ok',
      mode: 'live',
    });
  });

  it('rejects calendar-rollover dates and ranks leaderboard entries', async () => {
    expect(isValidUtcDateKey('2026-02-28')).toBe(true);
    expect(isValidUtcDateKey('2026-02-31')).toBe(false);
    expect(isValidUtcDateKey('2026-99-99')).toBe(false);

    const env = baseEnv();
    const badDate = await handleRequest(
      new Request('https://api.pulserush.gg/api/leaderboard?date=2026-02-31'),
      env
    );
    expect(badDate.status).toBe(400);

    await handleRequest(
      new Request('https://api.pulserush.gg/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateKey: '2026-12-01',
          clientId: 'user-a',
          name: 'Nova\u202E',
          score: 1200,
        }),
      }),
      env
    );
    await handleRequest(
      new Request('https://api.pulserush.gg/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateKey: '2026-12-01',
          clientId: 'user-a',
          name: 'Nova',
          score: 900, // lower score should not overwrite higher best
        }),
      }),
      env
    );

    const getRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/leaderboard?date=2026-12-01'),
      env
    );
    const json = (await getRes.json()) as {
      ok: boolean;
      entries: Array<{ rank: number; name: string; score: number }>;
    };
    expect(json.ok).toBe(true);
    expect(json.entries).toEqual([{ rank: 1, name: 'Nova', score: 1200 }]);
  });

  it('stores and retrieves duels with accept counter', async () => {
    const env = baseEnv();
    const createRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/duel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          v: 1,
          seed: 'seed-1',
          rivalName: 'Kai',
          rivalScore: 1500,
          checkpoints: [110, 120, 130],
        }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    const getRes = await handleRequest(
      new Request(`https://api.pulserush.gg/api/duel?id=${created.id}`),
      env
    );
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as { accepts: number; payload: { rivalScore: number } };
    expect(fetched.accepts).toBe(1);
    expect(fetched.payload.rivalScore).toBe(1500);
  });

  it('creates Stripe checkout sessions and verifies idempotent signed webhooks', async () => {
    const env = baseEnv();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: 'cs_live_1',
          url: 'https://checkout.stripe.com/c/pay/cs_live_1',
        }),
        { status: 200 }
      )
    );

    const checkoutRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skuId: 'rival_pro_bundle',
          clientId: 'client-1',
        }),
      }),
      env,
      undefined,
      { fetchFn: fetchMock as unknown as typeof fetch }
    );
    expect(checkoutRes.status).toBe(200);
    const checkoutJson = (await checkoutRes.json()) as { url: string };
    expect(checkoutJson.url).toContain('checkout.stripe.com');

    const nowSec = 1_760_000_000;
    const signStripe = (payload: string, ts: number) => {
      const v1 = createHmac('sha256', env.STRIPE_WEBHOOK_SECRET!)
        .update(`${ts}.${payload}`)
        .digest('hex');
      return `t=${ts},v1=${v1}`;
    };

    const rawEvent = JSON.stringify({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_live_1',
          client_reference_id: 'client-1',
          metadata: {
            skuId: 'rival_pro_bundle',
            clientId: 'client-1',
          },
        },
      },
    });

    // Reject expired signature (> 300s)
    const expiredRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/webhook', {
        method: 'POST',
        headers: {
          'Stripe-Signature': signStripe(rawEvent, nowSec - 400),
        },
        body: rawEvent,
      }),
      env,
      undefined,
      { nowSec: () => nowSec }
    );
    expect(expiredRes.status).toBe(400);

    // Accept valid signature
    const okRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/webhook', {
        method: 'POST',
        headers: {
          'Stripe-Signature': signStripe(rawEvent, nowSec),
        },
        body: rawEvent,
      }),
      env,
      undefined,
      { nowSec: () => nowSec }
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      ok: boolean;
      entitlements: {
        adFree: boolean;
        rivalPro: boolean;
        seasonPass: boolean;
        reviveTokens: number;
        unlockedSkins: string[];
        activeSkin: string;
        signature: string;
      };
    };
    expect(okJson.entitlements.adFree).toBe(true);
    expect(okJson.entitlements.rivalPro).toBe(true);
    expect(okJson.entitlements.reviveTokens).toBe(0);
    expect(okJson.entitlements.activeSkin).toBe('pro-ghost');
    expect(
      await verifyWorkerEntitlements(
        okJson.entitlements,
        env.ENTITLEMENT_HMAC_SECRET!
      )
    ).toBe(true);

    // Test consumable idempotency (+15 once even if webhook retries)
    const tokensEvent = JSON.stringify({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_tokens_1',
          metadata: { skuId: 'revive_tokens_15', clientId: 'client-1' },
        },
      },
    });
    await handleRequest(
      new Request('https://api.pulserush.gg/api/webhook', {
        method: 'POST',
        headers: { 'Stripe-Signature': signStripe(tokensEvent, nowSec) },
        body: tokensEvent,
      }),
      env,
      undefined,
      { nowSec: () => nowSec }
    );
    const dupRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/webhook', {
        method: 'POST',
        headers: { 'Stripe-Signature': signStripe(tokensEvent, nowSec) },
        body: tokensEvent,
      }),
      env,
      undefined,
      { nowSec: () => nowSec }
    );
    const dupJson = (await dupRes.json()) as {
      duplicate?: boolean;
      entitlements: { reviveTokens: number };
    };
    expect(dupJson.duplicate).toBe(true);
    expect(dupJson.entitlements.reviveTokens).toBe(15);

    const entRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/entitlements?clientId=client-1'),
      env
    );
    expect(entRes.status).toBe(200);
    const entJson = (await entRes.json()) as {
      entitlements: { reviveTokens: number; rivalPro: boolean };
    };
    expect(entJson.entitlements.reviveTokens).toBe(15);
    expect(entJson.entitlements.rivalPro).toBe(true);
  });

  it('ingests telemetry events and creates Telegram XTR invoices when configured', async () => {
    const env = baseEnv();
    const evRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          events: [
            { event: 'run_start', clientId: 'c1', sessionId: 's1', mode: 'classic' },
            { event: 'unknown_event', clientId: 'c1', sessionId: 's1' },
          ],
        }),
      }),
      env
    );
    expect(evRes.status).toBe(200);
    expect(await evRes.json()).toEqual({ ok: true, accepted: 1 });

    // Missing TELEGRAM_BOT_TOKEN -> 503
    const tgMissing = await handleRequest(
      new Request('https://api.pulserush.gg/api/telegram/invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skuId: 'ad_free_pass', clientId: 'c1' }),
      }),
      env
    );
    expect(tgMissing.status).toBe(503);

    env.TELEGRAM_BOT_TOKEN = '123456:TEST';
    const tgOk = await handleRequest(
      new Request('https://api.pulserush.gg/api/telegram/invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skuId: 'ad_free_pass', clientId: 'c1' }),
      }),
      env,
      undefined,
      {
        fetchFn: (async () =>
          new Response(
            JSON.stringify({ ok: true, result: 'https://t.me/$invoice123' }),
            { status: 200 }
          )) as unknown as typeof fetch,
      }
    );
    expect(tgOk.status).toBe(200);
    expect(await tgOk.json()).toEqual({
      ok: true,
      invoiceUrl: 'https://t.me/$invoice123',
    });
  });

  it('validates /api/checkout redirect URLs against ALLOWED_ORIGIN allowlist', async () => {
    const env = baseEnv();
    env.ALLOWED_ORIGIN = 'https://pulserush.gg,https://rocksfun.github.io';

    const capturedBodies: URLSearchParams[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(new URLSearchParams(String(init?.body ?? '')));
      return new Response(
        JSON.stringify({ id: 'cs_check', url: 'https://checkout.stripe.com/c/pay/cs_check' }),
        { status: 200 }
      );
    });

    // Untrusted successUrl / cancelUrl + untrusted Origin -> replaced with allowlisted fallback
    const badRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({
          skuId: 'ad_free_pass',
          clientId: 'client-sec',
          successUrl: 'https://evil.example/steal?session_id={CHECKOUT_SESSION_ID}',
          cancelUrl: 'https://pulserush.gg.evil.com/cancel',
        }),
      }),
      env,
      undefined,
      { fetchFn: fetchMock as unknown as typeof fetch }
    );
    expect(badRes.status).toBe(200);
    expect(capturedBodies[0]!.get('success_url')).toBe(
      'https://pulserush.gg/?checkout=success&session_id={CHECKOUT_SESSION_ID}&sku=ad_free_pass'
    );
    expect(capturedBodies[0]!.get('cancel_url')).toBe(
      'https://pulserush.gg/?checkout=cancel'
    );

    // Trusted successUrl / cancelUrl matching ALLOWED_ORIGIN -> preserved
    const okRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://rocksfun.github.io',
        },
        body: JSON.stringify({
          skuId: 'season_pass',
          clientId: 'client-sec',
          successUrl: 'https://rocksfun.github.io/pulse-rush/?checkout=success&session_id={CHECKOUT_SESSION_ID}',
          cancelUrl: 'https://rocksfun.github.io/pulse-rush/?checkout=cancel',
        }),
      }),
      env,
      undefined,
      { fetchFn: fetchMock as unknown as typeof fetch }
    );
    expect(okRes.status).toBe(200);
    expect(capturedBodies[1]!.get('success_url')).toBe(
      'https://rocksfun.github.io/pulse-rush/?checkout=success&session_id={CHECKOUT_SESSION_ID}'
    );
    expect(capturedBodies[1]!.get('cancel_url')).toBe(
      'https://rocksfun.github.io/pulse-rush/?checkout=cancel'
    );
  });

  it('bounds oversized /api/events props to valid parseable JSON <= 1024 chars', async () => {
    const { env, events } = baseEnvWithEvents();
    const res = await handleRequest(
      new Request('https://api.pulserush.gg/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          events: [
            {
              event: 'run_end',
              clientId: 'c1',
              sessionId: 's1',
              props: {
                blob: 'x"\\'.repeat(600),
                score: 4200,
              },
            },
          ],
        }),
      }),
      env
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, accepted: 1 });
    expect(events).toHaveLength(1);
    const stored = events[0]!.payload_json as string;
    expect(typeof stored).toBe('string');
    expect(stored.length).toBeLessThanOrEqual(1024);
    const parsed = JSON.parse(stored) as { truncated?: boolean; preview?: string };
    expect(parsed.truncated).toBe(true);
    expect(typeof parsed.preview).toBe('string');
  });

  it('rejects invalid/oversized POST /api/duel checkpoints and bounds GET /api/duel checkpoints (GAP-1)', async () => {
    const env = baseEnv();

    for (const badCheckpoints of [
      [-1],
      [1.5],
      ['bad'],
      [100_001],
      new Array(1201).fill(1),
    ]) {
      const res = await handleRequest(
        new Request('https://api.pulserush.gg/api/duel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            v: 1,
            seed: 'seed-bad',
            rivalName: 'Kai',
            rivalScore: 500,
            checkpoints: badCheckpoints,
          }),
        }),
        env
      );
      expect(res.status).toBe(400);
    }

    // Seed corrupt/oversized checkpoints_json directly in D1 and verify GET bounds it
    const badStored = [
      -5,
      1.5,
      'bad',
      200_000,
      ...Array.from({ length: 1300 }, (_, i) => i),
    ];
    await env.DB!.prepare(
      'INSERT INTO duels (id, seed, rival_name, rival_score, checkpoints_json, accepts, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
    )
      .bind('badcp1', 'seed-1', 'Kai', 500, JSON.stringify(badStored), 1)
      .run();

    const getRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/duel?id=badcp1'),
      env
    );
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as {
      payload: { checkpoints: number[] };
    };
    expect(fetched.payload.checkpoints).toHaveLength(1200);
    expect(
      fetched.payload.checkpoints.every(
        (n) => Number.isInteger(n) && n >= 0 && n <= 100_000
      )
    ).toBe(true);
  });

  it('returns structured 502/503 JSON with CORS on D1/fetch failures, 502 on Telegram ok:false, and guards props/webhook (GAP-3)', async () => {
    const throwingDb: D1Database = {
      prepare() {
        return {
          bind() {
            return this;
          },
          async first() {
            throw new Error('D1_ERROR');
          },
          async all() {
            throw new Error('D1_ERROR');
          },
          async run() {
            throw new Error('D1_ERROR');
          },
        };
      },
      async batch() {
        throw new Error('D1_BATCH_ERROR');
      },
    };

    const nowSec = 1_760_000_000;
    const webhookSecret = 'whsec_test_123';
    const rawWebhook = JSON.stringify({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_err_1',
          metadata: { skuId: 'ad_free_pass', clientId: 'c1' },
        },
      },
    });
    const v1 = createHmac('sha256', webhookSecret)
      .update(`${nowSec}.${rawWebhook}`)
      .digest('hex');

    const dbErrEnv: WorkerEnv = {
      DB: throwingDb,
      ALLOWED_ORIGIN: '*',
      STRIPE_SECRET_KEY: 'sk_test_123',
      STRIPE_WEBHOOK_SECRET: webhookSecret,
      TELEGRAM_BOT_TOKEN: '123:ABC',
    };

    const dbRoutes = [
      new Request('https://api.pulserush.gg/api/leaderboard?date=2026-12-01'),
      new Request('https://api.pulserush.gg/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dateKey: '2026-12-01', clientId: 'c1', name: 'A', score: 10 }),
      }),
      new Request('https://api.pulserush.gg/api/duel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ v: 1, seed: 's', rivalName: 'K', rivalScore: 10, checkpoints: [1] }),
      }),
      new Request('https://api.pulserush.gg/api/duel?id=abc'),
      new Request('https://api.pulserush.gg/api/webhook', {
        method: 'POST',
        headers: { 'Stripe-Signature': `t=${nowSec},v1=${v1}` },
        body: rawWebhook,
      }),
      new Request('https://api.pulserush.gg/api/entitlements?clientId=c1'),
      new Request('https://api.pulserush.gg/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: [{ event: 'run_start', clientId: 'c1', sessionId: 's1' }] }),
      }),
    ];

    for (const req of dbRoutes) {
      const res = await handleRequest(req, dbErrEnv, undefined, { nowSec: () => nowSec });
      expect(res.status).toBe(503);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      const body = (await res.json()) as { ok: boolean };
      expect(body.ok).toBe(false);
    }

    // Rejecting fetchFn -> 502 on /api/checkout and /api/telegram/invoice
    const failingFetch = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;

    const checkoutErr = await handleRequest(
      new Request('https://api.pulserush.gg/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skuId: 'ad_free_pass', clientId: 'c1' }),
      }),
      dbErrEnv,
      undefined,
      { fetchFn: failingFetch }
    );
    expect(checkoutErr.status).toBe(502);
    expect(checkoutErr.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const tgErr = await handleRequest(
      new Request('https://api.pulserush.gg/api/telegram/invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skuId: 'ad_free_pass', clientId: 'c1' }),
      }),
      dbErrEnv,
      undefined,
      { fetchFn: failingFetch }
    );
    expect(tgErr.status).toBe(502);

    // Telegram HTTP 200 { ok: false } -> 502
    const tgFalse = await handleRequest(
      new Request('https://api.pulserush.gg/api/telegram/invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skuId: 'ad_free_pass', clientId: 'c1' }),
      }),
      dbErrEnv,
      undefined,
      {
        fetchFn: (async () =>
          new Response(JSON.stringify({ ok: false }), { status: 200 })) as unknown as typeof fetch,
      }
    );
    expect(tgFalse.status).toBe(502);

    // Prototype pollution in /api/events props stripped
    const { env: evEnv, events } = baseEnvWithEvents();
    const protoRes = await handleRequest(
      new Request('https://api.pulserush.gg/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"events":[{"event":"run_start","clientId":"c1","sessionId":"s1","props":{"__proto__":{"polluted":true},"nested":{"constructor":{"x":1}},"safe":42}}]}',
      }),
      evEnv
    );
    expect(protoRes.status).toBe(200);
    const storedPayload = String(events[0]?.payload_json ?? '');
    expect(storedPayload).not.toContain('__proto__');
    expect(storedPayload).not.toContain('constructor');
    expect(storedPayload).toContain('"safe":42');

    // Oversized webhook body -> 413
    const hugeWebhook = await handleRequest(
      new Request('https://api.pulserush.gg/api/webhook', {
        method: 'POST',
        body: 'x'.repeat(140_000),
      }),
      evEnv
    );
    expect(hugeWebhook.status).toBe(413);
  });

  it('constrains wildcard checkout redirects to valid Origin and rejects non-digit Stripe timestamps (GAP-4)', async () => {
    const env = baseEnv();
    env.ALLOWED_ORIGIN = '*';
    const captured: URLSearchParams[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      captured.push(new URLSearchParams(String(init?.body ?? '')));
      return new Response(
        JSON.stringify({ id: 'cs_w', url: 'https://checkout.stripe.com/c/pay/cs_w' }),
        { status: 200 }
      );
    });

    const res = await handleRequest(
      new Request('https://api.pulserush.gg/api/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://pulserush.gg',
        },
        body: JSON.stringify({
          skuId: 'ad_free_pass',
          clientId: 'client-1',
          successUrl: 'https://evil.example/steal?session_id={CHECKOUT_SESSION_ID}',
          cancelUrl: 'https://bad url with spaces',
        }),
      }),
      env,
      undefined,
      { fetchFn: fetchMock as unknown as typeof fetch }
    );
    expect(res.status).toBe(200);
    expect(captured[0]!.get('success_url')).toBe(
      'https://pulserush.gg/?checkout=success&session_id={CHECKOUT_SESSION_ID}&sku=ad_free_pass'
    );
    expect(captured[0]!.get('cancel_url')).toBe(
      'https://pulserush.gg/?checkout=cancel'
    );

    const nowSec = 1_760_000_000;
    const payload = '{"type":"checkout.session.completed"}';
    const v1 = createHmac('sha256', env.STRIPE_WEBHOOK_SECRET!)
      .update(`${nowSec}.${payload}`)
      .digest('hex');
    expect(
      await verifyStripeWebhookSignature(
        payload,
        `t=${nowSec}evil,v1=${v1}`,
        env.STRIPE_WEBHOOK_SECRET!,
        nowSec
      )
    ).toBe(false);
  });
});
