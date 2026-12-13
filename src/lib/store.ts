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

/** A short summary of a past cast, for the home page. */
export interface SessionSummary {
  id: string;
  prompt: string;
  stage: string;
  seeds: { artist: string; title: string }[];
  songs: number; // playlist length once reeled in
  kept: number;
  collectionName?: string;
  recast?: number;
  updatedAt: string;
}

export interface Collection {
  id: string;
  name: string;
  createdAt: string;
  count: number;
  newCount: number; // songs not yet downloaded for Apple Music
}

export interface CollectionSong {
  songKey: string;
  artist: string;
  title: string;
  album?: string | null;
  year?: number | null;
  cover?: string | null;
  deezerId?: number | null;
  artistDeezerId?: number | null;
  features?: { genre: SparseVec; style: SparseVec; mood: SparseVec } | null;
  source?: string | null;
  addedAt?: string;
  exportedAt?: string | null;
}

export interface CollectionToss {
  songKey: string;
  artist: string;
  features?: { genre: SparseVec; style: SparseVec; mood: SparseVec } | null;
  strong: boolean;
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
  removeKnown(songKey: string): Promise<void>;
  removeFeedback(sessionId: string, songKey: string): Promise<void>;
  removeCollectionToss(id: string, songKey: string): Promise<void>;
  blockedArtists(): Promise<Set<string>>;
  blockArtist(artistKey: string, artist: string): Promise<void>;
  listBlocked(): Promise<{ key: string; artist: string }[]>;
  unblockArtist(artistKey: string): Promise<void>;
  recentSessions(limit: number): Promise<SessionSummary[]>;
  enGenresForArtists(artistKeys: string[]): Promise<Record<string, string[]>>;
  enGenreInfo(genres: string[]): Promise<Record<string, EnGenre>>;
  enLoaded(): Promise<boolean>;
  enArtistsInGenres(genres: string[], limit: number): Promise<string[]>;
  // Collections
  listCollections(): Promise<Collection[]>;
  createCollection(name: string): Promise<Collection>;
  renameCollection(id: string, name: string): Promise<void>;
  deleteCollection(id: string): Promise<void>;
  getCollection(id: string): Promise<Collection | undefined>;
  collectionSongs(id: string): Promise<CollectionSong[]>;
  addCollectionSongs(id: string, songs: CollectionSong[]): Promise<number>; // returns how many were new
  removeCollectionSong(id: string, songKey: string): Promise<void>;
  updateCollectionSongFeatures(id: string, songKey: string, patch: Partial<CollectionSong>): Promise<void>;
  markExported(id: string, songKeys: string[]): Promise<void>;
  collectionTosses(id: string): Promise<CollectionToss[]>;
  addCollectionToss(id: string, toss: CollectionToss): Promise<void>;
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
  collections = new Map<string, { id: string; name: string; createdAt: string }>();
  colSongs = new Map<string, Map<string, CollectionSong>>();
  colTosses = new Map<string, Map<string, CollectionToss>>();

  private summary(id: string): Collection | undefined {
    const c = this.collections.get(id);
    if (!c) return undefined;
    const songs = [...(this.colSongs.get(id)?.values() ?? [])];
    return { ...c, count: songs.length, newCount: songs.filter((x) => !x.exportedAt).length };
  }
  async listCollections() {
    return [...this.collections.keys()].map((id) => this.summary(id)!).sort((a, b) => a.name.localeCompare(b.name));
  }
  async createCollection(name: string) {
    const id = crypto.randomUUID();
    this.collections.set(id, { id, name, createdAt: new Date().toISOString() });
    this.colSongs.set(id, new Map());
    this.colTosses.set(id, new Map());
    return this.summary(id)!;
  }
  async renameCollection(id: string, name: string) {
    const c = this.collections.get(id);
    if (c) c.name = name;
  }
  async deleteCollection(id: string) {
    this.collections.delete(id);
    this.colSongs.delete(id);
    this.colTosses.delete(id);
  }
  async getCollection(id: string) {
    return this.summary(id);
  }
  async collectionSongs(id: string) {
    return [...(this.colSongs.get(id)?.values() ?? [])].sort((a, b) => (b.addedAt ?? "").localeCompare(a.addedAt ?? ""));
  }
  async addCollectionSongs(id: string, songs: CollectionSong[]) {
    const m = this.colSongs.get(id);
    if (!m) throw new Error("Collection not found");
    let added = 0;
    for (const x of songs) {
      if (m.has(x.songKey)) continue;
      m.set(x.songKey, { ...x, addedAt: new Date().toISOString(), exportedAt: null });
      added++;
    }
    return added;
  }
  async removeCollectionSong(id: string, songKey: string) {
    this.colSongs.get(id)?.delete(songKey);
  }
  async updateCollectionSongFeatures(id: string, songKey: string, patch: Partial<CollectionSong>) {
    const x = this.colSongs.get(id)?.get(songKey);
    if (x) Object.assign(x, patch);
  }
  async markExported(id: string, songKeys: string[]) {
    const now = new Date().toISOString();
    for (const k of songKeys) {
      const x = this.colSongs.get(id)?.get(k);
      if (x) x.exportedAt = now;
    }
  }
  async collectionTosses(id: string) {
    return [...(this.colTosses.get(id)?.values() ?? [])];
  }
  async addCollectionToss(id: string, toss: CollectionToss) {
    this.colTosses.get(id)?.set(toss.songKey, toss);
  }
  async removeCollectionToss(id: string, songKey: string) {
    this.colTosses.get(id)?.delete(songKey);
  }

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
  async removeKnown(songKey: string) {
    this.known.delete(songKey);
  }
  async removeFeedback(_sessionId: string, songKey: string) {
    this.feedback = this.feedback.filter((f) => f.songKey !== songKey);
  }
  async blockedArtists() {
    return new Set(this.blocked.keys());
  }
  async blockArtist(artistKey: string, artist: string) {
    this.blocked.set(artistKey, artist);
  }  async listBlocked() {
    return [...this.blocked.entries()].map(([key, artist]) => ({ key, artist })).sort((a, b) => a.artist.localeCompare(b.artist));
  }
  async unblockArtist(artistKey: string) {
    this.blocked.delete(artistKey);
  }
  async recentSessions(limit: number) {
    return [...this.sessions.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((st) => summarize({ ...st, verdicts: st.verdicts, updatedAt: new Date(st.createdAt).toISOString() }));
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
  async removeKnown(songKey: string) {
    await this.db.from("known_songs").delete().eq("song_key", songKey);
  }
  async removeFeedback(sessionId: string, songKey: string) {
    await this.db.from("feedback").delete().eq("session_id", sessionId).eq("song_key", songKey);
  }
  async blockedArtists() {
    const { data } = await this.db.from("blocklist").select("artist_key");
    return new Set((data ?? []).map((r) => r.artist_key as string));
  }
  async blockArtist(artistKey: string, artist: string) {
    await this.db.from("blocklist").upsert({ artist_key: artistKey, artist });
  }
  async listBlocked() {
    const { data } = await this.db.from("blocklist").select("artist_key, artist").order("artist");
    return (data ?? []).map((r) => ({ key: r.artist_key as string, artist: r.artist as string }));
  }
  async unblockArtist(artistKey: string) {
    await this.db.from("blocklist").delete().eq("artist_key", artistKey);
  }
  async recentSessions(limit: number) {
    // Pull only the small fields out of each session blob.
    const { data, error } = await this.db
      .from("sessions")
      .select("id, updated_at, prompt:state->>prompt, stage:state->>stage, seeds:state->seeds, playlist:state->playlist, verdicts:state->verdicts, collectionName:state->>collectionName, recast:state->>recast")
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r: Record<string, unknown>) => summarize({
      id: r.id as string,
      prompt: (r.prompt as string) ?? "",
      stage: (r.stage as string) ?? "",
      seeds: (r.seeds as { artist: string; title: string }[]) ?? [],
      playlist: (r.playlist as string[]) ?? [],
      verdicts: (r.verdicts as Record<string, string>) ?? {},
      collectionName: (r.collectionName as string) ?? undefined,
      recast: r.recast ? Number(r.recast) : undefined,
      updatedAt: r.updated_at as string,
    }));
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
  async listCollections() {
    const { data: cols } = await this.db.from("collections").select("id, name, created_at").order("name");
    const out: Collection[] = [];
    for (const c of cols ?? []) {
      const { count } = await this.db.from("collection_songs").select("song_key", { count: "exact", head: true }).eq("collection_id", c.id);
      const { count: fresh } = await this.db
        .from("collection_songs")
        .select("song_key", { count: "exact", head: true })
        .eq("collection_id", c.id)
        .is("exported_at", null);
      out.push({ id: c.id, name: c.name, createdAt: c.created_at, count: count ?? 0, newCount: fresh ?? 0 });
    }
    return out;
  }
  async createCollection(name: string) {
    const { data, error } = await this.db.from("collections").insert({ name }).select("id, name, created_at").single();
    if (error) throw new Error(error.message);
    return { id: data.id, name: data.name, createdAt: data.created_at, count: 0, newCount: 0 };
  }
  async renameCollection(id: string, name: string) {
    await this.db.from("collections").update({ name }).eq("id", id);
  }
  async deleteCollection(id: string) {
    await this.db.from("collections").delete().eq("id", id);
  }
  async getCollection(id: string) {
    return (await this.listCollections()).find((c) => c.id === id);
  }
  async collectionSongs(id: string) {
    const out: CollectionSong[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await this.db
        .from("collection_songs")
        .select("*")
        .eq("collection_id", id)
        .order("added_at", { ascending: false })
        .range(from, from + 999);
      for (const r of data ?? [])
        out.push({
          songKey: r.song_key, artist: r.artist, title: r.title, album: r.album, year: r.year, cover: r.cover,
          deezerId: r.deezer_id, artistDeezerId: r.artist_deezer_id, features: r.features, source: r.source,
          addedAt: r.added_at, exportedAt: r.exported_at,
        });
      if (!data || data.length < 1000) break;
    }
    return out;
  }
  async addCollectionSongs(id: string, songs: CollectionSong[]) {
    if (songs.length === 0) return 0;
    const existing = new Set((await this.collectionSongs(id)).map((x) => x.songKey));
    const rows = songs
      .filter((x) => !existing.has(x.songKey))
      .map((x) => ({
        collection_id: id, song_key: x.songKey, artist: x.artist, title: x.title, album: x.album ?? null, year: x.year ?? null,
        cover: x.cover ?? null, deezer_id: x.deezerId ?? null, artist_deezer_id: x.artistDeezerId ?? null,
        features: x.features ?? null, source: x.source ?? null,
      }));
    const unique = [...new Map(rows.map((r) => [r.song_key, r])).values()];
    for (let i = 0; i < unique.length; i += 500) {
      const { error } = await this.db.from("collection_songs").upsert(unique.slice(i, i + 500), { ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
    return unique.length;
  }
  async removeCollectionSong(id: string, songKey: string) {
    await this.db.from("collection_songs").delete().eq("collection_id", id).eq("song_key", songKey);
  }
  async updateCollectionSongFeatures(id: string, songKey: string, patch: Partial<CollectionSong>) {
    const row: Record<string, unknown> = {};
    if (patch.features !== undefined) row.features = patch.features;
    if (patch.year !== undefined) row.year = patch.year;
    if (patch.cover !== undefined) row.cover = patch.cover;
    if (patch.deezerId !== undefined) row.deezer_id = patch.deezerId;
    if (patch.artistDeezerId !== undefined) row.artist_deezer_id = patch.artistDeezerId;
    if (Object.keys(row).length) await this.db.from("collection_songs").update(row).eq("collection_id", id).eq("song_key", songKey);
  }
  async markExported(id: string, songKeys: string[]) {
    const now = new Date().toISOString();
    for (let i = 0; i < songKeys.length; i += 200)
      await this.db.from("collection_songs").update({ exported_at: now }).eq("collection_id", id).in("song_key", songKeys.slice(i, i + 200));
  }
  async collectionTosses(id: string) {
    const { data } = await this.db.from("collection_tosses").select("song_key, artist, features, strong").eq("collection_id", id);
    return (data ?? []).map((r) => ({ songKey: r.song_key, artist: r.artist, features: r.features, strong: r.strong }));
  }
  async addCollectionToss(id: string, toss: CollectionToss) {
    await this.db
      .from("collection_tosses")
      .upsert({ collection_id: id, song_key: toss.songKey, artist: toss.artist, features: toss.features ?? null, strong: toss.strong });
  }
  async removeCollectionToss(id: string, songKey: string) {
    await this.db.from("collection_tosses").delete().eq("collection_id", id).eq("song_key", songKey);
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

function summarize(r: {
  id: string;
  prompt: string;
  stage: string;
  seeds: { artist: string; title: string }[];
  playlist: string[];
  verdicts: Record<string, string>;
  collectionName?: string;
  recast?: number;
  updatedAt: string;
}): SessionSummary {
  return {
    id: r.id,
    prompt: r.prompt,
    stage: r.stage,
    seeds: r.seeds.map((x) => ({ artist: x.artist, title: x.title })),
    songs: r.playlist.length,
    kept: Object.values(r.verdicts).filter((v) => v === "yes").length,
    collectionName: r.collectionName,
    recast: r.recast,
    updatedAt: r.updatedAt,
  };
}
