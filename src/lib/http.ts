import { userAgent } from "./config";
import type { Store } from "./store";

/** Simple per-host spacing limiter (per server instance). */
class Spacer {
  private next = 0;
  constructor(private gapMs: number) {}
  async wait(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + this.gapMs;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }
}

// MusicBrainz asks for ~1 request/second per IP; Discogs allows 60/min with a token;
// Last.fm asks apps not to make several calls per second continuously; Deezer allows ~50 per 5 s.
const spacers: Record<string, Spacer> = {
  musicbrainz: new Spacer(1100),
  discogs: new Spacer(1050),
  lastfm: new Spacer(250),
  deezer: new Spacer(120),
};

export type Host = keyof typeof spacers;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface FetchOpts {
  host: Host;
  url: string;
  headers?: Record<string, string>;
  ttlSeconds: number; // cache lifetime
  store: Store;
  cacheKey?: string;
}

/**
 * GET JSON with caching, polite spacing and retry on 429/503.
 * Cached even when the remote says "not found" (stored as null) so misses are not refetched.
 */
export async function getJson<T>(opts: FetchOpts): Promise<T | null> {
  const key = opts.cacheKey ?? `${opts.host}:${opts.url}`;
  const cached = await opts.store.cacheGet<{ v: T | null }>(key);
  if (cached) return cached.v;

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    await spacers[opts.host].wait();
    try {
      const res = await fetch(opts.url, {
        headers: { "User-Agent": userAgent(), Accept: "application/json", ...opts.headers },
        cache: "no-store",
      });
      if (res.status === 404) {
        await opts.store.cacheSet(key, { v: null }, opts.ttlSeconds);
        return null;
      }
      if (res.status === 429 || res.status === 503) {
        const retry = Number(res.headers.get("retry-after")) || 2 ** attempt * 1.5;
        await new Promise((r) => setTimeout(r, retry * 1000));
        lastErr = new HttpError(res.status, `${opts.host} rate limited`);
        continue;
      }
      if (!res.ok) throw new HttpError(res.status, `${opts.host} ${res.status}`);
      const body = (await res.json()) as T;
      await opts.store.cacheSet(key, { v: body }, opts.ttlSeconds);
      return body;
    } catch (e) {
      lastErr = e;
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export const DAY = 86400;
