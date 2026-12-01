import { NextResponse } from 'next/server';
import { pokemonFetch } from '../../../../../lib/pokemonServer';

export const revalidate = 300;

// Search results are public card data — nothing user-specific — so let the
// browser and CDN serve repeats. `stale-while-revalidate` matters more than
// the 5-minute freshness window here: typing back over a search term, or
// reopening the listing modal, now answers from cache instantly and
// refreshes in the background.
const CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400, stale-if-error=86400',
};

// Errors must never be cached at the edge (Workers Caching would otherwise
// apply heuristic freshness to a response with no Cache-Control).
const NO_STORE = { 'Cache-Control': 'no-store' };

const OPTIONAL_TOKENS = new Set([
  'ex',
  'gx',
  'v',
  'vmax',
  'vstar',
  'mega',
  'break',
  'prime',
  'legend',
  'lvx',
]);

function escapeLucene(value: string) {
  return value.replace(/([+\-!(){}\[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');
}

function normalizeToken(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function tokenizeSearch(value: string) {
  return value
    .split(/\s+/g)
    .map((raw) => {
      const trimmed = raw.trim();
      return { raw: trimmed, norm: normalizeToken(trimmed) };
    })
    .filter((token) => token.raw && token.norm);
}

function buildContainsQuery(tokens: Array<{ raw: string; norm: string }>) {
  return tokens
    .slice(0, 6)
    .map(({ raw }) => {
      const escaped = escapeLucene(raw);
      return `(name:*${escaped}* OR set.name:*${escaped}* OR number:*${escaped}*)`;
    })
    .join(' AND ');
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const name = (url.searchParams.get('name') ?? '').trim();
  const pageSizeRaw = url.searchParams.get('pageSize') ?? '20';

  if (!name) {
    return NextResponse.json({ data: [] }, { status: 200, headers: CACHE_HEADERS });
  }

  if (name.length > 60) {
    return NextResponse.json({ error: { message: 'Search term too long.' } }, { status: 400, headers: NO_STORE });
  }

  const pageSizeNumber = Math.max(1, Math.min(36, Number.parseInt(pageSizeRaw, 10) || 20));
  const pageSize = String(pageSizeNumber);

  const tokens = tokenizeSearch(name);
  if (tokens.length === 0) {
    return NextResponse.json({ data: [] }, { status: 200, headers: CACHE_HEADERS });
  }

  const primary = buildContainsQuery(tokens);
  const coreTokens = tokens.filter((token) => !OPTIONAL_TOKENS.has(token.norm));
  const core = coreTokens.length > 0 ? buildContainsQuery(coreTokens) : '';

  const nameQuery = core && core !== primary ? `(${primary}) OR (${core})` : primary;

  // Optional `setIds` (comma separated) narrows the search to those sets. The
  // listing modal's "My Collection" mode passes the sets the user owns cards
  // in, so their cards are not crowded out of the page by everyone else's.
  const setIds = (url.searchParams.get('setIds') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^[a-z0-9.]+$/i.test(id))
    .slice(0, 60);
  const q = setIds.length > 0
    ? `(${nameQuery}) AND (${setIds.map((id) => `set.id:${id}`).join(' OR ')})`
    : nameQuery;
  const search = new URLSearchParams({ q, pageSize, orderBy: '-set.releaseDate' });

  const response = await pokemonFetch(`/cards?${search.toString()}`, {
    next: { revalidate },
  });

  const json = await response.json();
  return NextResponse.json(json, {
    status: response.status,
    headers: response.ok ? CACHE_HEADERS : NO_STORE,
  });
}
