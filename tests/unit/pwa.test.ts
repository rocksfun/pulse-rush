// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const SW_PATH = path.resolve(process.cwd(), 'public/sw.js');
const SW_SOURCE = fs.readFileSync(SW_PATH, 'utf8');

interface MockResponseInit {
  body?: string;
  status?: number;
  statusText?: string;
  type?: ResponseType;
}

class MockSwResponse {
  readonly status: number;
  readonly statusText: string;
  readonly type: ResponseType;
  readonly ok: boolean;
  private readonly bodyText: string;

  constructor(body = '', init: MockResponseInit = {}) {
    this.bodyText = body;
    this.status = init.status ?? 200;
    this.statusText = init.statusText ?? 'OK';
    this.type = init.type ?? 'basic';
    this.ok = this.status >= 200 && this.status < 300;
  }

  async text(): Promise<string> {
    return this.bodyText;
  }

  clone(): MockSwResponse {
    return new MockSwResponse(this.bodyText, {
      status: this.status,
      statusText: this.statusText,
      type: this.type,
    });
  }
}

interface SwHarnessOptions {
  scope?: string;
  origin?: string;
  networkHandlers?: Record<string, () => Promise<MockSwResponse>>;
  omitCacheKeys?: boolean;
}

function createSwHarness(options: SwHarnessOptions = {}) {
  const origin = options.origin ?? 'https://example.com';
  const scope = options.scope ?? `${origin}/`;
  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, MockSwResponse>();
  const addAllCalls: string[][] = [];
  const putCalls: string[] = [];
  const cacheDeleteCalls: string[] = [];
  const skipWaiting = vi.fn(async () => {});
  const claim = vi.fn(async () => {});

  const resolveKey = (req: string | { url: string }): string =>
    typeof req === 'string' ? new URL(req, scope).href : new URL(req.url, scope).href;

  const fetchMock = vi.fn(async (req: string | { url: string }) => {
    const key = resolveKey(req);
    const handler = options.networkHandlers?.[key];
    if (handler) {
      return handler();
    }
    throw new TypeError(`Network offline for ${key}`);
  });

  const cacheObj: {
    addAll: (urls: string[]) => Promise<void>;
    put: (req: string | { url: string }, res: MockSwResponse) => Promise<void>;
    match: (req: string | { url: string }) => Promise<MockSwResponse | undefined>;
    keys?: () => Promise<Array<{ url: string }>>;
    delete?: (req: string | { url: string }) => Promise<boolean>;
  } = {
    addAll: vi.fn(async (urls: string[]) => {
      addAllCalls.push([...urls]);
      for (const u of urls) {
        const res = await fetchMock(u);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} for ${u}`);
        }
        store.set(resolveKey(u), res);
      }
    }),
    put: vi.fn(async (req: string | { url: string }, res: MockSwResponse) => {
      const key = resolveKey(req);
      putCalls.push(key);
      store.set(key, res);
    }),
    match: vi.fn(async (req: string | { url: string }) => {
      return store.get(resolveKey(req));
    }),
    ...(options.omitCacheKeys
      ? {}
      : {
          keys: vi.fn(async () =>
            Array.from(store.keys()).map((url) => ({ url }))
          ),
          delete: vi.fn(async (req: string | { url: string }) => {
            const key = resolveKey(req);
            cacheDeleteCalls.push(key);
            return store.delete(key);
          }),
        }),
  };

  const cachesMock = {
    open: vi.fn(async () => cacheObj),
    match: vi.fn(async (req: string | { url: string }) => store.get(resolveKey(req))),
    keys: vi.fn(async () => ['pulse-rush-v1']),
    delete: vi.fn(async () => true),
  };

  const selfMock = {
    location: new URL(scope),
    registration: { scope },
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners.set(type, fn);
    },
    skipWaiting,
    clients: { claim },
  };

  vm.runInNewContext(SW_SOURCE, {
    self: selfMock,
    caches: cachesMock,
    fetch: fetchMock,
    URL,
    Response: MockSwResponse,
    Promise,
    Set,
    Array,
  });

  async function dispatchInstall(): Promise<void> {
    const handler = listeners.get('install');
    if (!handler) throw new Error('Missing install listener');
    const waited: Promise<unknown>[] = [];
    handler({
      waitUntil: (p: Promise<unknown>) => {
        waited.push(p);
      },
    });
    await Promise.all(waited);
  }

  async function dispatchActivate(): Promise<void> {
    const handler = listeners.get('activate');
    if (!handler) throw new Error('Missing activate listener');
    const waited: Promise<unknown>[] = [];
    handler({
      waitUntil: (p: Promise<unknown>) => {
        waited.push(p);
      },
    });
    await Promise.all(waited);
  }

  async function dispatchFetch(req: {
    url: string;
    method?: string;
    mode?: string;
  }): Promise<{ response: MockSwResponse | undefined; waited: Promise<unknown>[] }> {
    const handler = listeners.get('fetch');
    if (!handler) throw new Error('Missing fetch listener');
    let responded: Promise<MockSwResponse> | undefined;
    const waited: Promise<unknown>[] = [];
    handler({
      request: {
        url: req.url,
        method: req.method ?? 'GET',
        mode: req.mode ?? 'cors',
      },
      respondWith: (p: Promise<MockSwResponse>) => {
        responded = p;
      },
      waitUntil: (p: Promise<unknown>) => {
        waited.push(p);
      },
    });
    const response = responded ? await responded : undefined;
    await Promise.all(waited);
    return { response, waited };
  }

  return {
    store,
    addAllCalls,
    putCalls,
    cacheDeleteCalls,
    skipWaiting,
    claim,
    fetchMock,
    dispatchInstall,
    dispatchActivate,
    dispatchFetch,
  };
}

describe('PWA Service Worker & registration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('precaches Vite ./assets/*.js and ./assets/*.css from cached index.html on install (root scope)', async () => {
    const indexHtml = `<!doctype html><html><head>
      <script type="module" crossorigin src="./assets/index-CL7SSZqi.js"></script>
      <link rel="stylesheet" crossorigin href="./assets/index-DrzQtFx4.css">
    </head><body></body></html>`;

    const sw = createSwHarness({
      origin: 'https://example.com',
      scope: 'https://example.com/',
      networkHandlers: {
        'https://example.com/': async () => new MockSwResponse(indexHtml, { type: 'basic' }),
        'https://example.com/index.html': async () => new MockSwResponse(indexHtml, { type: 'basic' }),
        'https://example.com/manifest.json': async () => new MockSwResponse('{}'),
        'https://example.com/icons/icon.svg': async () => new MockSwResponse('<svg/>'),
        'https://example.com/icons/icon-192.png': async () => new MockSwResponse('png'),
        'https://example.com/icons/icon-512.png': async () => new MockSwResponse('png'),
        'https://example.com/privacy.html': async () => new MockSwResponse('<html/>'),
        'https://example.com/support.html': async () => new MockSwResponse('<html/>'),
        'https://example.com/assets/index-CL7SSZqi.js': async () =>
          new MockSwResponse('console.log("ok")', { type: 'cors' }),
        'https://example.com/assets/index-DrzQtFx4.css': async () =>
          new MockSwResponse('body{}', { type: 'cors' }),
      },
    });

    await sw.dispatchInstall();
    expect(sw.skipWaiting).toHaveBeenCalledTimes(1);
    expect(sw.addAllCalls).toHaveLength(2);
    expect(sw.addAllCalls[1]).toEqual([
      'https://example.com/assets/index-CL7SSZqi.js',
      'https://example.com/assets/index-DrzQtFx4.css',
    ]);
    expect(sw.store.has('https://example.com/assets/index-CL7SSZqi.js')).toBe(true);
    expect(sw.store.has('https://example.com/assets/index-DrzQtFx4.css')).toBe(true);

    // Offline reload with query string falls back to cached APP_SHELL_URL and serves precached JS
    const navResult = await sw.dispatchFetch({
      url: 'https://example.com/?monetization=sandbox',
      mode: 'navigate',
    });
    expect(navResult.response?.ok).toBe(true);
    expect(await navResult.response?.text()).toContain('index-CL7SSZqi.js');

    const jsResult = await sw.dispatchFetch({
      url: 'https://example.com/assets/index-CL7SSZqi.js',
      mode: 'cors',
    });
    expect(jsResult.response?.ok).toBe(true);
    expect(await jsResult.response?.text()).toBe('console.log("ok")');
  });

  it('normalizes subpath /pulse-rush/assets/* against registration scope and handles HTML without assets', async () => {
    const subpathHtml = `<!doctype html><html><head>
      <script type="module" crossorigin src="/pulse-rush/assets/app-123.js"></script>
      <link rel="stylesheet" crossorigin href="/pulse-rush/assets/app-456.css">
    </head></html>`;

    const swSub = createSwHarness({
      origin: 'https://rocksfun.github.io',
      scope: 'https://rocksfun.github.io/pulse-rush/',
      networkHandlers: {
        'https://rocksfun.github.io/pulse-rush/': async () => new MockSwResponse(subpathHtml),
        'https://rocksfun.github.io/pulse-rush/index.html': async () =>
          new MockSwResponse(subpathHtml),
        'https://rocksfun.github.io/pulse-rush/manifest.json': async () => new MockSwResponse('{}'),
        'https://rocksfun.github.io/pulse-rush/icons/icon.svg': async () =>
          new MockSwResponse('<svg/>'),
        'https://rocksfun.github.io/pulse-rush/icons/icon-192.png': async () =>
          new MockSwResponse('png'),
        'https://rocksfun.github.io/pulse-rush/icons/icon-512.png': async () =>
          new MockSwResponse('png'),
        'https://rocksfun.github.io/pulse-rush/privacy.html': async () =>
          new MockSwResponse('<html/>'),
        'https://rocksfun.github.io/pulse-rush/support.html': async () =>
          new MockSwResponse('<html/>'),
        'https://rocksfun.github.io/pulse-rush/assets/app-123.js': async () =>
          new MockSwResponse('js'),
        'https://rocksfun.github.io/pulse-rush/assets/app-456.css': async () =>
          new MockSwResponse('css'),
      },
    });

    await swSub.dispatchInstall();
    expect(swSub.addAllCalls[1]).toEqual([
      'https://rocksfun.github.io/pulse-rush/assets/app-123.js',
      'https://rocksfun.github.io/pulse-rush/assets/app-456.css',
    ]);

    // Dev HTML without ./assets/ does not call addAll a second time or throw
    const devHtml = `<!doctype html><html><script type="module" src="/src/main.ts"></script></html>`;
    const swDev = createSwHarness({
      networkHandlers: {
        'https://example.com/': async () => new MockSwResponse(devHtml),
        'https://example.com/index.html': async () => new MockSwResponse(devHtml),
        'https://example.com/manifest.json': async () => new MockSwResponse('{}'),
        'https://example.com/icons/icon.svg': async () => new MockSwResponse('<svg/>'),
        'https://example.com/icons/icon-192.png': async () => new MockSwResponse('png'),
        'https://example.com/icons/icon-512.png': async () => new MockSwResponse('png'),
        'https://example.com/privacy.html': async () => new MockSwResponse('<html/>'),
        'https://example.com/support.html': async () => new MockSwResponse('<html/>'),
      },
    });
    await swDev.dispatchInstall();
    expect(swDev.addAllCalls).toHaveLength(1);
    expect(swDev.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('caches both basic and cors same-origin responses and never resolves respondWith to undefined offline', async () => {
    const sw = createSwHarness({
      origin: 'https://example.com',
      scope: 'https://example.com/',
      networkHandlers: {
        'https://example.com/assets/cors-mod.js': async () =>
          new MockSwResponse('export const x = 1;', { type: 'cors', status: 200 }),
        'https://example.com/assets/basic-style.css': async () =>
          new MockSwResponse('body{}', { type: 'basic', status: 200 }),
        'https://example.com/assets/opaque.js': async () =>
          new MockSwResponse('', { type: 'opaque', status: 200 }),
      },
    });

    const corsRes = await sw.dispatchFetch({
      url: 'https://example.com/assets/cors-mod.js',
      mode: 'cors',
    });
    expect(corsRes.response?.ok).toBe(true);
    expect(sw.store.has('https://example.com/assets/cors-mod.js')).toBe(true);

    const basicRes = await sw.dispatchFetch({
      url: 'https://example.com/assets/basic-style.css',
      mode: 'no-cors',
    });
    expect(basicRes.response?.ok).toBe(true);
    expect(sw.store.has('https://example.com/assets/basic-style.css')).toBe(true);

    await sw.dispatchFetch({
      url: 'https://example.com/assets/opaque.js',
      mode: 'no-cors',
    });
    expect(sw.store.has('https://example.com/assets/opaque.js')).toBe(false);

    // Offline cache miss for uncached subresource must return Response(503), never undefined
    const missRes = await sw.dispatchFetch({
      url: 'https://example.com/assets/missing.js',
      mode: 'cors',
    });
    expect(missRes.response).toBeInstanceOf(MockSwResponse);
    expect(missRes.response?.status).toBe(503);
    expect(missRes.response?.statusText).toBe('Offline');
  });

  it('registers Service Worker immediately when document.readyState is complete, or on load otherwise', async () => {
    const { registerServiceWorker } = await import('../../src/main.ts');
    const registerMock = vi.fn(async (_url: string) => ({}));
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { register: registerMock },
      configurable: true,
    });

    Object.defineProperty(document, 'readyState', {
      value: 'complete',
      configurable: true,
    });
    registerServiceWorker();
    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(registerMock.mock.calls[0]?.[0]).toMatch(/sw\.js$/);

    registerMock.mockClear();
    Object.defineProperty(document, 'readyState', {
      value: 'loading',
      configurable: true,
    });
    registerServiceWorker();
    expect(registerMock).toHaveBeenCalledTimes(0);

    window.dispatchEvent(new Event('load'));
    expect(registerMock).toHaveBeenCalledTimes(1);
  });

  it('prunes stale ./assets/* entries on activate while keeping active assets and shell URLs, and no-ops safely without assets', async () => {
    const activeHtml = `<!doctype html><html><head>
      <script type="module" crossorigin src="./assets/index-NEW111.js"></script>
      <link rel="stylesheet" crossorigin href="./assets/index-NEW222.css">
    </head></html>`;

    const sw = createSwHarness({
      origin: 'https://rocksfun.github.io',
      scope: 'https://rocksfun.github.io/pulse-rush/',
      networkHandlers: {
        'https://rocksfun.github.io/pulse-rush/': async () => new MockSwResponse(activeHtml),
        'https://rocksfun.github.io/pulse-rush/index.html': async () =>
          new MockSwResponse(activeHtml),
        'https://rocksfun.github.io/pulse-rush/manifest.json': async () =>
          new MockSwResponse('{}'),
        'https://rocksfun.github.io/pulse-rush/icons/icon.svg': async () =>
          new MockSwResponse('<svg/>'),
        'https://rocksfun.github.io/pulse-rush/icons/icon-192.png': async () =>
          new MockSwResponse('png'),
        'https://rocksfun.github.io/pulse-rush/icons/icon-512.png': async () =>
          new MockSwResponse('png'),
        'https://rocksfun.github.io/pulse-rush/privacy.html': async () =>
          new MockSwResponse('<html/>'),
        'https://rocksfun.github.io/pulse-rush/support.html': async () =>
          new MockSwResponse('<html/>'),
        'https://rocksfun.github.io/pulse-rush/assets/index-NEW111.js': async () =>
          new MockSwResponse('new-js'),
        'https://rocksfun.github.io/pulse-rush/assets/index-NEW222.css': async () =>
          new MockSwResponse('new-css'),
      },
    });

    // Seed stale hashed assets alongside active ones
    sw.store.set(
      'https://rocksfun.github.io/pulse-rush/assets/index-OLD000.js',
      new MockSwResponse('old-js')
    );
    sw.store.set(
      'https://rocksfun.github.io/pulse-rush/assets/index-OLD999.css',
      new MockSwResponse('old-css')
    );

    await sw.dispatchInstall();
    await sw.dispatchActivate();

    expect(sw.claim).toHaveBeenCalledTimes(1);
    expect(sw.cacheDeleteCalls).toEqual([
      'https://rocksfun.github.io/pulse-rush/assets/index-OLD000.js',
      'https://rocksfun.github.io/pulse-rush/assets/index-OLD999.css',
    ]);
    expect(sw.store.has('https://rocksfun.github.io/pulse-rush/assets/index-OLD000.js')).toBe(
      false
    );
    expect(sw.store.has('https://rocksfun.github.io/pulse-rush/assets/index-NEW111.js')).toBe(
      true
    );
    expect(sw.store.has('https://rocksfun.github.io/pulse-rush/index.html')).toBe(true);
    expect(sw.store.has('https://rocksfun.github.io/pulse-rush/manifest.json')).toBe(true);

    // Safe no-op when index.html has no assets (dev mode)
    const swNoAssets = createSwHarness();
    swNoAssets.store.set(
      'https://example.com/index.html',
      new MockSwResponse('<!doctype html><script type="module" src="/src/main.ts"></script>')
    );
    swNoAssets.store.set(
      'https://example.com/assets/keep-me.js',
      new MockSwResponse('keep')
    );
    await swNoAssets.dispatchActivate();
    expect(swNoAssets.cacheDeleteCalls).toEqual([]);
    expect(swNoAssets.store.has('https://example.com/assets/keep-me.js')).toBe(true);

    // Safe no-op when cache.keys is unavailable
    const swMinimalCache = createSwHarness({ omitCacheKeys: true });
    swMinimalCache.store.set('https://example.com/index.html', new MockSwResponse(activeHtml));
    await expect(swMinimalCache.dispatchActivate()).resolves.toBeUndefined();
  });

  it('serves v2 HTML (never stale v1 ?duel= HTML) offline after v1 -> v2 deploy upgrade', async () => {
    const v1Html = `<!doctype html><html><head>
      <script type="module" crossorigin src="./assets/index-V1.js"></script>
      <link rel="stylesheet" crossorigin href="./assets/index-V1.css">
    </head><body>v1</body></html>`;
    const v2Html = `<!doctype html><html><head>
      <script type="module" crossorigin src="./assets/index-V2.js"></script>
      <link rel="stylesheet" crossorigin href="./assets/index-V2.css">
    </head><body>v2</body></html>`;
    const privacyHtml = '<!doctype html><html><body>Privacy Policy</body></html>';

    const scope = 'https://rocksfun.github.io/pulse-rush/';
    let currentHtml = v1Html;
    let online = true;

    const sw = createSwHarness({
      origin: 'https://rocksfun.github.io',
      scope,
      networkHandlers: {
        [`${scope}`]: async () => {
          if (!online) throw new TypeError('offline');
          return new MockSwResponse(currentHtml);
        },
        [`${scope}index.html`]: async () => {
          if (!online) throw new TypeError('offline');
          return new MockSwResponse(currentHtml);
        },
        [`${scope}?duel=ABC`]: async () => {
          if (!online) throw new TypeError('offline');
          return new MockSwResponse(currentHtml);
        },
        [`${scope}manifest.json`]: async () => new MockSwResponse('{}'),
        [`${scope}icons/icon.svg`]: async () => new MockSwResponse('<svg/>'),
        [`${scope}icons/icon-192.png`]: async () => new MockSwResponse('png'),
        [`${scope}icons/icon-512.png`]: async () => new MockSwResponse('png'),
        [`${scope}privacy.html`]: async () => {
          if (!online) throw new TypeError('offline');
          return new MockSwResponse(privacyHtml);
        },
        [`${scope}support.html`]: async () => new MockSwResponse('<html>support</html>'),
        [`${scope}assets/index-V1.js`]: async () => new MockSwResponse('v1-js'),
        [`${scope}assets/index-V1.css`]: async () => new MockSwResponse('v1-css'),
        [`${scope}assets/index-V2.js`]: async () => new MockSwResponse('v2-js'),
        [`${scope}assets/index-V2.css`]: async () => new MockSwResponse('v2-css'),
      },
    });

    // V1 install + activate + online ?duel=ABC visit (plus legacy seeded query entry)
    await sw.dispatchInstall();
    await sw.dispatchActivate();
    await sw.dispatchFetch({ url: `${scope}?duel=ABC`, mode: 'navigate' });
    // Even if a legacy v1 SW had cached ?duel=LEGACY directly, v2 activate must prune it
    sw.store.set(`${scope}?duel=LEGACY`, new MockSwResponse(v1Html));

    // V2 deploy
    currentHtml = v2Html;
    await sw.dispatchInstall();
    await sw.dispatchActivate();

    expect(sw.store.has(`${scope}assets/index-V1.js`)).toBe(false);
    expect(sw.store.has(`${scope}?duel=LEGACY`)).toBe(false);
    expect(sw.store.has(`${scope}assets/index-V2.js`)).toBe(true);

    // Go offline and navigate to ?duel=ABC & ?duel=LEGACY & privacy.html
    online = false;
    const duelRes = await sw.dispatchFetch({ url: `${scope}?duel=ABC`, mode: 'navigate' });
    expect(duelRes.response?.ok).toBe(true);
    const duelBody = await duelRes.response?.text();
    expect(duelBody).toContain('index-V2.js');
    expect(duelBody).not.toContain('index-V1.js');

    const legacyRes = await sw.dispatchFetch({ url: `${scope}?duel=LEGACY`, mode: 'navigate' });
    expect(legacyRes.response?.ok).toBe(true);
    expect(await legacyRes.response?.text()).toContain('index-V2.js');

    const privRes = await sw.dispatchFetch({ url: `${scope}privacy.html`, mode: 'navigate' });
    expect(privRes.response?.ok).toBe(true);
    expect(await privRes.response?.text()).toContain('Privacy Policy');
  });
});
