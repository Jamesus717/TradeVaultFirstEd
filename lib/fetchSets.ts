// Client helpers: the card API routes sit on a flaky upstream, so retry a few
// times with backoff before giving up. Returns the last Response either way.
const DELAYS_MS = [400, 1000, 2000];

// `retries` caps the extra attempts; each server attempt can already spend up
// to ~12s retrying upstream, so callers that just need one more go pass 1.
export async function fetchWithRetry(url: string, retries: number = DELAYS_MS.length): Promise<Response> {
  let last: Response | undefined;
  const maxRetries = Math.min(retries, DELAYS_MS.length);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, DELAYS_MS[attempt - 1]));
    }
    try {
      last = await fetch(url);
      // 4xx is a real answer; only server errors are worth another go.
      if (last.ok || last.status < 500) return last;
    } catch (err) {
      if (attempt === maxRetries) throw err;
    }
  }

  return last as Response;
}

export function fetchSets(): Promise<Response> {
  return fetchWithRetry('/api/pokemon/sets');
}
