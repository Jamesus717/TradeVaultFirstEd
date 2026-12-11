import 'server-only';

const POKEMON_API_BASE_URL = 'https://api.pokemontcg.io/v2';

// The Pokémon TCG API is deprecated (successor: Scrydex) and existing keys
// stop working on 2027-03-01. Until then it is flaky: on 2026-09-12 roughly
// two in three requests came back 500/502, and the same URL succeeded on a
// retry. Failures return in ~200ms, so a few quick retries cost little and
// turn most of them into successes. Only GETs, only 5xx and network errors —
// a 4xx is a real answer and is returned as-is.
// Still ~50% 5xx on 2026-12-01; 4 attempts let ~1 in 16 uncached searches
// fail, 6 brings that to ~1 in 64. Fast failures only: a timeout is not
// retried, and no new attempt starts after RETRY_BUDGET_MS, so a hung
// upstream can't hold a request for 6 x the timeout.
const MAX_ATTEMPTS = 6;
const RETRY_DELAYS_MS = [150, 300, 500, 700, 900];
const RETRY_BUDGET_MS = 12000;
// A hung upstream must not hang the page; a timeout is not retried (see below).
// The timer also covers reading the body, and a 250-card set page can take
// ~10s to stream, so this is generous (8s cut big sets off on 2026-10-22).
const REQUEST_TIMEOUT_MS = 25000;

function getPokemonApiKey() {
  return process.env.POKEMON_TCG_API_KEY ?? process.env.NEXT_PUBLIC_POKEMON_TCG_API_KEY ?? '';
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pokemonFetch(path: string, init?: RequestInit) {
  const apiKey = getPokemonApiKey();
  const headers = new Headers(init?.headers);

  if (apiKey) {
    headers.set('X-Api-Key', apiKey);
  }

  const method = (init?.method ?? 'GET').toUpperCase();
  const attempts = method === 'GET' ? MAX_ATTEMPTS : 1;
  let lastError: unknown;

  const startedAt = Date.now();

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) {
      await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 600);
    }
    // Checked after each attempt, counting the wait before the next one, so
    // no attempt starts after the budget.
    const isLast = () =>
      attempt === attempts - 1 ||
      Date.now() - startedAt + (RETRY_DELAYS_MS[attempt] ?? 600) > RETRY_BUDGET_MS;

    try {
      const response = await fetch(`${POKEMON_API_BASE_URL}${path}`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        ...init,
        headers,
      });
      if (response.status < 500 || isLast()) {
        return response;
      }
      lastError = new Error(`Pokémon TCG API ${response.status}`);
    } catch (err) {
      lastError = err;
      const timedOut = err instanceof Error && err.name === 'TimeoutError';
      if (timedOut || isLast()) {
        throw err;
      }
    }
  }

  throw lastError;
}


type CachedEntry = { data: unknown; cachedAt: number };

const memoryCache = new Map<string, CachedEntry>();

// max-age, not s-maxage: Workers Caching turns stale-while-revalidate and
// stale-if-error OFF when s-maxage is present. max-age also lets the phone's
// browser keep a copy.
export const OK_CACHE_CONTROL =
  'public, max-age=3600, stale-while-revalidate=86400, stale-if-error=604800';

function fallbackResponse(data: unknown) {
  return Response.json(data, { headers: { 'Cache-Control': 'no-store', 'X-Fallback': '1' } });
}

// GET + JSON with a per-isolate cache. Rules that fix the "Failed to load sets"
// bug: only successes are cached, errors are never marked cacheable (so the CDN
// can't pin a failure for an hour), and when upstream fails we serve the last
// good copy, however old, instead of an error. With no good copy either, an
// optional fallback source gets a go before the error is returned.
export async function pokemonCachedJson(
  path: string,
  ttlMs: number,
  cacheControl: string = OK_CACHE_CONTROL,
  fallback?: () => Promise<unknown | null>
): Promise<Response> {
  const cached = memoryCache.get(path);

  if (cached && Date.now() - cached.cachedAt < ttlMs) {
    return Response.json(cached.data, { headers: { 'Cache-Control': cacheControl } });
  }

  try {
    const response = await pokemonFetch(path);

    if (response.ok) {
      const data = await response.json();
      memoryCache.set(path, { data, cachedAt: Date.now() });
      return Response.json(data, { headers: { 'Cache-Control': cacheControl } });
    }

    if (cached) {
      return Response.json(cached.data, {
        headers: { 'Cache-Control': 'no-store', 'X-Stale': '1' },
      });
    }

    // A 429 (rate limited) is as much an outage for our users as a 5xx.
    if (response.status >= 500 || response.status === 429) {
      const fromFallback = await fallback?.();
      if (fromFallback) {
        return fallbackResponse(fromFallback);
      }
    }

    // 4xx is a real answer (e.g. unknown set): pass it through, uncached.
    const status = response.status >= 500 ? 502 : response.status;
    return Response.json(
      { error: { message: `Pokémon TCG API returned ${response.status}.`, status: response.status } },
      { status, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    if (cached) {
      return Response.json(cached.data, {
        headers: { 'Cache-Control': 'no-store', 'X-Stale': '1' },
      });
    }
    // Timeouts and dropped connections are as much an outage as a 5xx.
    const fromFallback = await fallback?.();
    if (fromFallback) {
      return fallbackResponse(fromFallback);
    }
    return Response.json(
      { error: { message: 'Pokémon TCG API is unreachable.', status: 502 } },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
