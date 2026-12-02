const CACHE_NAME = 'pulse-rush-v1';

function scopedUrl(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

const APP_SHELL_URL = scopedUrl('./');
const INDEX_URL = scopedUrl('./index.html');
const PRECACHE_URLS = [
  APP_SHELL_URL,
  INDEX_URL,
  scopedUrl('./manifest.json'),
  scopedUrl('./icons/icon.svg'),
  scopedUrl('./icons/icon-192.png'),
  scopedUrl('./icons/icon-512.png'),
  scopedUrl('./privacy.html'),
  scopedUrl('./support.html'),
];

const ASSET_PATH_RE =
  /(?:["'\s(=])(?:\.\/|\/(?:[A-Za-z0-9._-]+\/)*)?assets\/([A-Za-z0-9._-]+\.(?:js|css|woff2?|png|svg))/g;

function extractAssetUrlsFromHtml(html) {
  const urls = [];
  ASSET_PATH_RE.lastIndex = 0;
  let match;
  while ((match = ASSET_PATH_RE.exec(html)) !== null) {
    urls.push(scopedUrl(`./assets/${match[1]}`));
  }
  return Array.from(new Set(urls));
}

function isCacheableSameOrigin(response) {
  return Boolean(
    response && response.ok && (response.type === 'basic' || response.type === 'cors')
  );
}

function offlineFallbackResponse() {
  return new Response('Offline', { status: 503, statusText: 'Offline' });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(PRECACHE_URLS);
        const indexResponse =
          (await cache.match(INDEX_URL)) || (await cache.match(APP_SHELL_URL));
        if (indexResponse) {
          const html = await indexResponse.text();
          const uniqueAssets = extractAssetUrlsFromHtml(html);
          if (uniqueAssets.length > 0) {
            await cache.addAll(uniqueAssets);
          }
        }
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(async () => {
        const cache = await caches.open(CACHE_NAME);
        const indexResponse =
          (await cache.match(INDEX_URL)) || (await cache.match(APP_SHELL_URL));
        if (
          indexResponse &&
          typeof cache.keys === 'function' &&
          typeof cache.delete === 'function'
        ) {
          const html = await indexResponse.text();
          const activeAssets = new Set(extractAssetUrlsFromHtml(html));
          const assetPrefix = scopedUrl('./assets/');
          const appShellQueryPrefix = `${APP_SHELL_URL}?`;
          const indexQueryPrefix = `${INDEX_URL}?`;
          const cachedRequests = await cache.keys();
          await Promise.all(
            cachedRequests
              .filter((req) => {
                const reqUrl = typeof req === 'string' ? req : req.url;
                if (typeof reqUrl !== 'string') return false;
                if (
                  activeAssets.size > 0 &&
                  reqUrl.startsWith(assetPrefix) &&
                  !activeAssets.has(reqUrl)
                ) {
                  return true;
                }
                if (
                  reqUrl.startsWith(appShellQueryPrefix) ||
                  reqUrl.startsWith(indexQueryPrefix)
                ) {
                  return true;
                }
                return false;
              })
              .map((req) => cache.delete(req))
          );
        }
      })
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const scopePath = new URL(self.registration.scope).pathname;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith(`${scopePath}api/`)) {
    return;
  }

  if (request.mode === 'navigate') {
    const isAppShellNav =
      url.pathname === scopePath || url.pathname === `${scopePath}index.html`;
    const normalizedNavKey = isAppShellNav
      ? url.pathname === `${scopePath}index.html`
        ? INDEX_URL
        : APP_SHELL_URL
      : url.search
        ? `${url.origin}${url.pathname}`
        : request;

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableSameOrigin(response)) {
            const copy = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(normalizedNavKey, copy))
                .catch(() => {})
            );
          }
          return response;
        })
        .catch(async () => {
          if (isAppShellNav) {
            return (
              (await caches.match(APP_SHELL_URL)) ||
              (await caches.match(INDEX_URL)) ||
              (await caches.match(request)) ||
              offlineFallbackResponse()
            );
          }
          return (
            (await caches.match(normalizedNavKey)) ||
            (await caches.match(request)) ||
            (await caches.match(APP_SHELL_URL)) ||
            (await caches.match(INDEX_URL)) ||
            offlineFallbackResponse()
          );
        })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      const networkFetch = fetch(request)
        .then(async (response) => {
          if (isCacheableSameOrigin(response)) {
            await cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        })
        .catch(() => cached || offlineFallbackResponse());

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      const response = await networkFetch;
      return response || offlineFallbackResponse();
    })
  );
});
