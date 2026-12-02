export interface LocationLike {
  origin: string;
  pathname: string;
}

function normalizePathname(rawPathname: string, baseUrl?: string): string {
  let pathname = rawPathname || '/';
  // Strip trailing index.html while keeping directory slash
  pathname = pathname.replace(/\/index\.html$/i, '/');
  if (pathname === 'index.html') {
    pathname = '/';
  }
  if (!pathname.startsWith('/')) {
    pathname = `/${pathname}`;
  }

  // If pathname is '/' and an explicit subpath baseUrl (like '/pulse-rush/') is given,
  // preserve '/' unless baseUrl is an absolute-path subpath.
  if (pathname === '/' && baseUrl && baseUrl.startsWith('/') && baseUrl !== '/') {
    const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    return cleanBase;
  }

  return pathname;
}

export function buildAppUrl(
  params: Record<string, string | undefined>,
  locationLike?: LocationLike,
  baseUrl?: string
): string {
  const loc: LocationLike =
    locationLike ??
    (typeof window !== 'undefined' && window.location
      ? { origin: window.location.origin, pathname: window.location.pathname }
      : { origin: 'https://pulse-rush.local', pathname: '/' });

  const origin =
    loc.origin && loc.origin !== 'null' ? loc.origin.replace(/\/+$/g, '') : '';
  const pathname = normalizePathname(loc.pathname, baseUrl);

  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value.length > 0) {
      searchParams.set(key, value);
    }
  }
  const query = searchParams.toString();
  return query.length > 0 ? `${origin}${pathname}?${query}` : `${origin}${pathname}`;
}
