/**
 * Data sources: Deezer (catalog, ISRC, previews), Last.fm (tags, similarity, play counts),
 * MusicBrainz (genres, original release year, Discogs links), Discogs (styles, credits, collector stats).
 * All calls are cached and rate limited. Every method returns null / [] instead of throwing on
 * "not found" so one missing source never breaks a session.
 */
import { config } from "./config";
import { DAY, getJson } from "./http";
import type { Store } from "./store";
import { normalizeName } from "./tags";
import type { Credit, TrackRef } from "./types";

export interface TagCount {
  name: string;
  count: number;
}
export interface DeezerTrack extends TrackRef {
  deezerId: number;
  isrc?: string;
  artistDeezerId?: number;
  rank?: number;
}
export interface LfmStats {
  listeners: number;
  playcount: number;
  tags: TagCount[];
}
export interface MbRecording {
  genres: TagCount[];
  artistId?: string;
  artistName?: string;
  firstYear?: number;
}
export interface MbArtist {
  genres: TagCount[];
  discogsArtistId?: number;
}
export interface DiscogsHit {
  releaseId: number;
  genres: string[];
  styles: string[];
  year?: number;
  label?: string;
  have: number;
  want: number;
}
export interface DiscogsRelease {
  credits: Credit[];
  label?: string;
  have: number;
  want: number;
  rating?: number;
  ratingCount?: number;
}

export interface Sources {
  searchTracks(q: string, limit?: number): Promise<DeezerTrack[]>;
  findTrack(artist: string, title: string): Promise<DeezerTrack | null>;
  trackDetail(deezerId: number): Promise<{ isrc?: string; year?: number } | null>;
  deezerRelatedArtists(artistDeezerId: number, limit: number): Promise<{ id: number; name: string }[]>;
  deezerArtistTop(artistDeezerId: number, limit: number): Promise<DeezerTrack[]>;
  deezerArtistRadio(artistDeezerId: number, limit: number): Promise<DeezerTrack[]>;
  similarTracks(artist: string, title: string, limit: number): Promise<{ artist: string; title: string; match: number }[]>;
  similarArtists(artist: string, limit: number): Promise<{ name: string; match: number }[]>;
  artistTopTracks(artist: string, limit: number): Promise<{ title: string; playcount: number; listeners: number }[]>;
  tagTopTracks(tag: string, page: number, limit: number): Promise<{ artist: string; title: string }[]>;
  artistTags(artist: string): Promise<TagCount[]>;
  artistStats(artist: string): Promise<{ listeners: number; playcount: number } | null>;
  trackInfo(artist: string, title: string): Promise<LfmStats | null>;
  mbByIsrc(isrc: string): Promise<MbRecording | null>;
  mbArtist(mbid: string): Promise<MbArtist | null>;
  discogsSearch(artist: string, title: string): Promise<DiscogsHit | null>;
  discogsRelease(releaseId: number, title: string): Promise<DiscogsRelease | null>;
}

/* ---------- helpers ---------- */

const num = (x: unknown): number => {
  const n = typeof x === "number" ? x : Number(x);
  return Number.isFinite(n) ? n : 0;
};
const arr = <T>(x: T | T[] | undefined | null): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const yearOf = (d: unknown): number | undefined => {
  const m = typeof d === "string" ? d.match(/^(\d{4})/) : null;
  const y = m ? Number(m[1]) : num(d);
  return y > 1800 && y < 2100 ? y : undefined;
};
/** Rank-based weights for tag lists that come without counts. */
const ranked = (names: string[]): TagCount[] => names.map((name, i) => ({ name, count: 100 / (1 + 0.25 * i) }));
const cleanDiscogsName = (n: string) => n.replace(/\s*\(\d+\)$/, "").replace(/\*$/, "").trim();

export function normalizeRole(role: string): string | null {
  const r = role.toLowerCase();
  if (/mastered|lacquer|design|photo|artwork|liner|art direction|layout|management|a&r|cover|pressed|distributed|copyright|phonographic|licensed|marketed|manufactured/.test(r)) return null;
  if (/arrang/.test(r)) return "arranger";
  if (/produc/.test(r)) return "producer";
  if (/conduct|directed by|leader/.test(r)) return "conductor";
  if (/written|lyrics|music by|composed|songwriter/.test(r)) return "writer";
  if (/engineer|mixed|recorded/.test(r)) return null;
  return "performer";
}

/* ---------- live implementation ---------- */

export function liveSources(store: Store): Sources {
  const lfm = (params: Record<string, string | number>, ttlDays: number) => {
    if (!config.lastfmKey) return Promise.resolve(null); // Last.fm is optional
    const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: config.lastfmKey, format: "json", autocorrect: "1" });
    return getJson<Record<string, any>>({
      host: "lastfm",
      url: `https://ws.audioscrobbler.com/2.0/?${qs}`,
      cacheKey: `lastfm:${JSON.stringify(params)}`,
      ttlSeconds: ttlDays * DAY,
      store,
    }).then((b) => (b && !("error" in b) ? b : null));
  };
  const dz = (path: string, ttlDays: number) =>
    getJson<Record<string, any>>({ host: "deezer", url: `https://api.deezer.com${path}`, ttlSeconds: ttlDays * DAY, store }).then((b) =>
      b && !("error" in b) ? b : null,
    );
  const mb = (path: string) =>
    getJson<Record<string, any>>({ host: "musicbrainz", url: `https://musicbrainz.org/ws/2${path}`, ttlSeconds: 90 * DAY, store });
  const dg = (path: string, ttlDays: number) =>
    getJson<Record<string, any>>({
      host: "discogs",
      url: `https://api.discogs.com${path}`,
      cacheKey: `discogs:${path}`,
      headers: config.discogsToken ? { Authorization: `Discogs token=${config.discogsToken}` } : {},
      ttlSeconds: ttlDays * DAY,
      store,
    });

  const toDeezer = (t: any): DeezerTrack => ({
    key: "",
    deezerId: t.id,
    title: t.title_short ?? t.title,
    artist: t.artist?.name ?? "",
    artistDeezerId: t.artist?.id,
    album: t.album?.title,
    preview: t.preview || null,
    cover: t.album?.cover_medium ?? null,
    rank: t.rank,
  });

  return {
    async searchTracks(q, limit = 10) {
      const b = await dz(`/search?q=${encodeURIComponent(q)}&limit=${limit}`, 7);
      return arr(b?.data).map(toDeezer);
    },
    async findTrack(artist, title) {
      const q = `artist:"${artist.replace(/"/g, "")}" track:"${title.replace(/"/g, "")}"`;
      const b = await dz(`/search?q=${encodeURIComponent(q)}&limit=5`, 30);
      const want = normalizeName(artist);
      const wantTitle = normalizeName(title);
      let hits = arr(b?.data).map(toDeezer);
      if (hits.length === 0) {
        // Strict field search missed (punctuation, "feat.", remaster suffixes): try a plain search and match by name.
        const loose = await dz(`/search?q=${encodeURIComponent(`${artist} ${title}`)}&limit=10`, 30);
        hits = arr(loose?.data)
          .map(toDeezer)
          .filter((h) => normalizeName(h.artist) === want || normalizeName(h.title) === wantTitle);
      }
      return hits.find((h) => normalizeName(h.artist) === want && normalizeName(h.title) === wantTitle) ?? hits.find((h) => normalizeName(h.artist) === want) ?? hits[0] ?? null;
    },
    async trackDetail(id) {
      const b = await dz(`/track/${id}`, 90);
      if (!b) return null;
      return { isrc: b.isrc || undefined, year: yearOf(b.release_date) ?? yearOf(b.album?.release_date) };
    },
    async deezerRelatedArtists(id, limit) {
      const b = await dz(`/artist/${id}/related?limit=${limit}`, 30);
      return arr(b?.data).map((a: any) => ({ id: a.id, name: a.name }));
    },
    async deezerArtistTop(id, limit) {
      const b = await dz(`/artist/${id}/top?limit=${limit}`, 14);
      return arr(b?.data).map(toDeezer);
    },
    async deezerArtistRadio(id, limit) {
      const b = await dz(`/artist/${id}/radio?limit=${limit}`, 7);
      return arr(b?.data).map(toDeezer);
    },
    async similarTracks(artist, title, limit) {
      const b = await lfm({ method: "track.getsimilar", artist, track: title, limit }, 30);
      return arr(b?.similartracks?.track).map((t: any) => ({ artist: t.artist?.name ?? "", title: t.name, match: num(t.match) }));
    },
    async similarArtists(artist, limit) {
      const b = await lfm({ method: "artist.getsimilar", artist, limit }, 30);
      return arr(b?.similarartists?.artist).map((a: any) => ({ name: a.name, match: num(a.match) }));
    },
    async artistTopTracks(artist, limit) {
      const b = await lfm({ method: "artist.gettoptracks", artist, limit }, 14);
      return arr(b?.toptracks?.track).map((t: any) => ({ title: t.name, playcount: num(t.playcount), listeners: num(t.listeners) }));
    },
    async tagTopTracks(tag, page, limit) {
      const b = await lfm({ method: "tag.gettoptracks", tag, page, limit }, 14);
      return arr(b?.tracks?.track).map((t: any) => ({ artist: t.artist?.name ?? "", title: t.name }));
    },
    async artistTags(artist) {
      const b = await lfm({ method: "artist.gettoptags", artist }, 60);
      return arr(b?.toptags?.tag)
        .map((t: any) => ({ name: String(t.name), count: num(t.count) }))
        .filter((t) => t.count >= 5)
        .slice(0, 25);
    },
    async artistStats(artist) {
      const b = await lfm({ method: "artist.getinfo", artist }, 7);
      if (!b?.artist) return null;
      return { listeners: num(b.artist.stats?.listeners), playcount: num(b.artist.stats?.playcount) };
    },
    async trackInfo(artist, title) {
      const b = await lfm({ method: "track.getinfo", artist, track: title }, 7);
      if (!b?.track) return null;
      return {
        listeners: num(b.track.listeners),
        playcount: num(b.track.playcount),
        tags: ranked(arr(b.track.toptags?.tag).map((t: any) => String(t.name))),
      };
    },
    async mbByIsrc(isrc) {
      const b = await mb(`/isrc/${encodeURIComponent(isrc)}?inc=artists+genres&fmt=json`);
      const recs = arr(b?.recordings);
      if (recs.length === 0) return null;
      const best = [...recs].sort((a: any, c: any) => arr(c.genres).length - arr(a.genres).length)[0];
      const years = recs.map((r: any) => yearOf(r["first-release-date"])).filter((y): y is number => !!y);
      const credit = arr(best["artist-credit"])[0];
      return {
        genres: arr(best.genres).map((g: any) => ({ name: g.name, count: num(g.count) || 1 })),
        artistId: credit?.artist?.id,
        artistName: credit?.artist?.name,
        firstYear: years.length ? Math.min(...years) : undefined,
      };
    },
    async mbArtist(mbid) {
      const b = await mb(`/artist/${mbid}?inc=genres+url-rels&fmt=json`);
      if (!b) return null;
      const discogsUrl = arr(b.relations).find((r: any) => r.type === "discogs")?.url?.resource as string | undefined;
      const m = discogsUrl?.match(/artist\/(\d+)/);
      return {
        genres: arr(b.genres).map((g: any) => ({ name: g.name, count: num(g.count) || 1 })),
        discogsArtistId: m ? Number(m[1]) : undefined,
      };
    },
    async discogsSearch(artist, title) {
      if (!config.discogsToken) return null;
      const qs = new URLSearchParams({ artist, track: title, type: "release", per_page: "8" });
      const b = await dg(`/database/search?${qs}`, 90);
      const hits = arr(b?.results).filter((r: any) => arr(r.style).length > 0 || arr(r.genre).length > 0);
      if (hits.length === 0) return null;
      // Prefer the earliest release (the original, not a reissue).
      hits.sort((a: any, c: any) => (yearOf(a.year) ?? 9999) - (yearOf(c.year) ?? 9999));
      const h = hits[0];
      return {
        releaseId: h.id,
        genres: arr(h.genre).map(String),
        styles: arr(h.style).map(String),
        year: yearOf(h.year),
        label: arr(h.label)[0] ? cleanDiscogsName(String(arr(h.label)[0])) : undefined,
        have: num(h.community?.have),
        want: num(h.community?.want),
      };
    },
    async discogsRelease(id, title) {
      if (!config.discogsToken) return null;
      const b = await dg(`/releases/${id}`, 180);
      if (!b) return null;
      const credits: Credit[] = [];
      const push = (list: any[]) => {
        for (const c of list) {
          const role = normalizeRole(String(c.role ?? ""));
          if (role && c.name) credits.push({ name: cleanDiscogsName(String(c.name)), role });
        }
      };
      push(arr(b.extraartists));
      const want = normalizeName(title);
      const track = arr(b.tracklist).find((t: any) => normalizeName(String(t.title ?? "")) === want);
      if (track) push(arr(track.extraartists));
      const label = arr(b.labels)[0]?.name ? cleanDiscogsName(String(arr(b.labels)[0].name)) : undefined;
      return {
        credits,
        label,
        have: num(b.community?.have),
        want: num(b.community?.want),
        rating: b.community?.rating?.average != null ? num(b.community.rating.average) : undefined,
        ratingCount: b.community?.rating?.count != null ? num(b.community.rating.count) : undefined,
      };
    },
  };
}
