import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config";
import type { SessionState, SparseVec } from "./types";

export interface FeedbackRow {
  songKey: string;
  artist: string;
  title: string;
  verdict: "yes" | "no" | "known"; // as stored in the database
  features?: { genre: SparseVec; style: SparseVec; mood: SparseVec; strength?: number }; // strength 2 = Trophy / Toss far
}

export interface EnGenre {
  genre: string;
  x: number;
  y: number;
  r?: number;
  g?: number;
  b?: number;
}

export interface Store {
  cacheGet<T>(key: string): Promise<T | undefined>;
  cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  getSession(id: string): Promise<SessionState | undefined>;
  saveSession(s: SessionState): Promise<void>;
  addFeedback(sessionId: string, row: FeedbackRow): Promise<void>;
  allFeedback(): Promise<FeedbackRow[]>;
  knownKeys(): Promise<Set<string>>;
  addKnown(songKey: string, artist: string, title: string): Promise<void>;
  blockedArtists(): Promise<Set<string>>;
  blockArtist(artistKey: string, artist: string): Promise<void>;
  enGenresForArtists(artistKeys: string[]): Promise<Record<string, string[]>>;
  enGenreInfo(genres: string[]): Promise<Record<string, EnGenre>>;
  enLoaded(): Promise<boolean>;
  enArtistsInGenres(genres: string[], limit: number): Promise<string[]>;
}

/* ---------------- In-memory (local dev and tests) ---------------- */

export class MemoryStore implements Store {
  cache = new Map<string, { value: unknown; expires: number }>();
  sessions = new Map<string, SessionState>();
  feedback: FeedbackRow[] = [];
  known = new Map<string, { artist: string; title: string }>();
  blocked = new Map<string, string>();
  enArtist = new Map<string, string[]>();
  enGenres = new Map<string, EnGenre>();

  async cacheGet<T>(key: string) {
    const hit = this.cache.get(key);
    if (!hit || hit.expires < Date.now()) return undefined;
    return hit.value as T;
  }
  async cacheSet(key: string, value: unknown, ttlSeconds: number) {
    this.cache.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
  }
  async getSession(id: string) {
    const s = this.sessions.get(id);
    return s ? structuredClone(s) : undefined;
  }
  async saveSession(s: SessionState) {
    this.sessions.set(s.id, structuredClone(s));
  }
  async addFeedback(_sessionId: string, row: FeedbackRow) {
    this.feedback.push(row);
  }
  async allFeedback() {
    return [...this.feedback];
  }
  async knownKeys() {
    return new Set(this.known.keys());
  }
  async addKnown(songKey: string, artist: string, title: string) {
    this.known.set(songKey, { artist, title });
  }
  async blockedArtists() {
    return new Set(this.blocked.keys());
  }
  async blockArtist(artistKey: string, artist: string) {
    this.blocked.set(artistKey, artist);
  }
  async enGenresForArtists(artistKeys: string[]) {
    const out: Record<string, string[]> = {};
    for (const k of artistKeys) {
      const g = this.enArtist.get(k);
      if (g) out[k] = g;
    }
    return out;
  }
  async enGenreInfo(genres: string[]) {
    const out: Record<string, EnGenre> = {};
    for (const g of genres) {
      const info = this.enGenres.get(g);
      if (info) out[g] = info;
    }
    return out;
  }
  async enLoaded() {
    return this.enGenres.size > 0;
  }
  async enArtistsInGenres(genres: string[], limit: number) {
    const want = new Set(genres);
    const out: string[] = [];
    for (const [artist, gs] of this.enArtist) if (gs.some((g) => want.has(g))) out.push(artist);
    return out.slice(0, limit);
  }
}

/* ---------------- Supabase (deployed) ---------------- */

export class SupabaseStore implements Store {
  private db: SupabaseClient;
  private enLoadedCache?: boolean;

  constructor(url: string, key: string) {
    this.db = createClient(url, key, { auth: { persistSession: false } });
  }

  async cacheGet<T>(key: string) {
    const { data } = await this.db.from("api_cache").select("value, expires_at").eq("key", key).maybeSingle();
    if (!data || new Date(data.expires_at).getTime() < Date.now()) return undefined;
    return data.value as T;
  }
  async cacheSet(key: string, value: unknown, ttlSeconds: number) {
    const expires_at = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    await this.db.from("api_cache").upsert({ key, value, expires_at });
  }
  async getSession(id: string) {
    const { data } = await this.db.from("sessions").select("state").eq("id", id).maybeSingle();
    return (data?.state as SessionState | undefined) ?? undefined;
  }
  async saveSession(s: SessionState) {
    const { error } = await this.db
      .from("sessions")
      .upsert({ id: s.id, state: s, updated_at: new Date().toISOString() });
    if (error) throw new Error(`Could not save session: ${error.message}`);
  }
  async addFeedback(sessionId: string, row: FeedbackRow) {
    await this.db.from("feedback").insert({
      session_id: sessionId,
      song_key: row.songKey,
      artist: row.artist,
      title: row.title,
      verdict: row.verdict,
      features: row.features ?? null,
    });
  }
  async allFeedback() {
    const rows: FeedbackRow[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await this.db
        .from("feedback")
        .select("song_key, artist, title, verdict, features")
        .order("id")
        .range(from, from + 999);
      if (!data || data.length === 0) break;
      for (const r of data)
        rows.push({ songKey: r.song_key, artist: r.artist, title: r.title, verdict: r.verdict, features: r.features ?? undefined });
      if (data.length < 1000) break;
    }
    return rows;
  }
  async knownKeys() {
    const out = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const { data } = await this.db.from("known_songs").select("song_key").range(from, from + 999);
      if (!data || data.length === 0) break;
      for (const r of data) out.add(r.song_key);
      if (data.length < 1000) break;
    }
    return out;
  }
  async addKnown(songKey: string, artist: string, title: string) {
    await this.db.from("known_songs").upsert({ song_key: songKey, artist, title });
  }
  async blockedArtists() {
    const { data } = await this.db.from("blocklist").select("artist_key");
    return new Set((data ?? []).map((r) => r.artist_key as string));
  }
  async blockArtist(artistKey: string, artist: string) {
    await this.db.from("blocklist").upsert({ artist_key: artistKey, artist });
  }
  async enGenresForArtists(artistKeys: string[]) {
    const out: Record<string, string[]> = {};
    if (artistKeys.length === 0) return out;
    const { data } = await this.db.from("en_artist_genres").select("artist_key, genre").in("artist_key", artistKeys);
    for (const r of data ?? []) (out[r.artist_key] ??= []).push(r.genre);
    return out;
  }
  async enGenreInfo(genres: string[]) {
    const out: Record<string, EnGenre> = {};
    if (genres.length === 0) return out;
    const { data } = await this.db.from("en_genres").select("genre, x, y, r, g, b").in("genre", genres);
    for (const r of data ?? []) out[r.genre] = r as EnGenre;
    return out;
  }
  async enLoaded() {
    if (this.enLoadedCache !== undefined) return this.enLoadedCache;
    const { count } = await this.db.from("en_genres").select("genre", { count: "exact", head: true });
    this.enLoadedCache = (count ?? 0) > 0;
    return this.enLoadedCache;
  }
  async enArtistsInGenres(genres: string[], limit: number) {
    if (genres.length === 0) return [];
    const { data } = await this.db.from("en_artist_genres").select("artist").in("genre", genres).limit(limit * 4);
    const names = [...new Set((data ?? []).map((r) => r.artist as string))];
    // Shuffle so every station does not start from the same artists.
    for (let i = names.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [names[i], names[j]] = [names[j], names[i]];
    }
    return names.slice(0, limit);
  }
}

// Kept on globalThis so every route shares one store in local dev (Next bundles routes separately).
const g = globalThis as unknown as { __musicAlgoStore?: Store };

export function getStore(): Store {
  if (!g.__musicAlgoStore) {
    if (config.supabaseUrl && config.supabaseKey) g.__musicAlgoStore = new SupabaseStore(config.supabaseUrl, config.supabaseKey);
    else {
      const mem = new MemoryStore();
      for (const a of STARTER_BLOCKLIST) mem.blocked.set(a.toLowerCase(), a);
      g.__musicAlgoStore = mem;
    }
  }
  return g.__musicAlgoStore;
}

/** Your starter blocklist (also inserted by the database migration). */
export const STARTER_BLOCKLIST = ["Shaboozey", "sombr"];
