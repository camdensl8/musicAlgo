/**
 * The station pipeline as a resumable state machine. Each call to advance() works until its
 * time budget runs out, saves its place, and returns. The browser keeps calling until done,
 * so no single serverless request has to run for minutes.
 *
 *   resolve -> candidates -> prefilter -> enrich -> round (keep/toss) -> final -> done
 */
import { config } from "./config";
import { enrichTrack } from "./enrich";
import { applyFeedback, buildProfile } from "./profile";
import { parsePrompt } from "./prompt";
import { buildContext, pickDiverse, scorePool, type Taste } from "./score";
import type { Sources } from "./sources";
import type { CollectionSong, Store } from "./store";
import { classifyTag, normalizeName, songKey } from "./tags";
import type { CandidateStub, SessionState, Task, TrackFeatures, TrackRef, Verdict } from "./types";
import { addTo, cosine, mean, merge, unit } from "./vectors";

export interface Deps {
  sources: Sources;
  store: Store;
  now?: () => number;
  budgetMs?: number;
  roundSize?: number;
  playlistSize?: number;
  enrichLimit?: number;
}

const CREDIT_LIMIT = 20; // Discogs credit lookups per session (they are the slowest call)
const MAX_STUBS = 400;
const MAX_PREFILTER_ARTISTS = 120;
const FINAL_WAIT_MS = 60_000;

export function newSession(
  id: string,
  prompt: string,
  seeds: TrackRef[],
  opts: { avoid?: string[]; recast?: number; collectionId?: string; collectionName?: string } = {},
): SessionState {
  return {
    id,
    collectionId: opts.collectionId,
    collectionName: opts.collectionName,
    avoid: opts.avoid ?? [],
    recast: opts.recast ?? 0,
    prompt,
    seeds: seeds.map((s) => ({ ...s, key: songKey(s.artist, s.title) })),
    stage: "resolve",
    message: "Rigging the line",
    seedFeatures: [],
    tasks: [],
    stubs: [],
    artistTags: {},
    queue: [],
    enriched: {},
    failed: [],
    round: [],
    verdicts: {},
    strong: {},
    playlist: [],
    why: {},
    finalRequested: false,
    createdAt: Date.now(),
  };
}

export async function advance(state: SessionState, deps: Deps): Promise<SessionState> {
  const now = deps.now ?? Date.now;
  const start = now();
  const budget = deps.budgetMs ?? config.workBudgetMs;
  const timeLeft = () => budget - (now() - start);
  const s = state;

  try {
    if (s.stage === "resolve") await stageResolve(s, deps, timeLeft);
    if (s.stage === "candidates") await stageCandidates(s, deps, timeLeft);
    if (s.stage === "prefilter") await stagePrefilter(s, deps, timeLeft);
    if (s.stage === "enrich" || s.stage === "round" || s.stage === "final") await stageEnrich(s, deps, timeLeft);
    if (s.stage === "final") await stageFinal(s, deps, now);
  } catch (e) {
    s.stage = "error";
    s.error = e instanceof Error ? e.message : String(e);
    s.message = "The line snapped";
  }
  await deps.store.saveSession(s);
  return s;
}

/* ---------------- resolve: enrich the seed songs and build the profile ---------------- */

async function stageResolve(s: SessionState, deps: Deps, timeLeft: () => number) {
  const enLoaded = await deps.store.enLoaded();
  for (const seed of s.seeds) {
    if (s.seedFeatures.some((f) => f.key === seed.key)) continue;
    if (timeLeft() < 4000 && s.seedFeatures.length > 0) return;
    const f = await enrichTrack(deps.sources, deps.store, { artist: seed.artist, title: seed.title, coSim: 1, via: ["seed"] }, seed, {
      credits: true,
      enLoaded,
    });
    s.seedFeatures.push(f ?? { ...emptyFeatures(seed), key: seed.key });
    await deps.store.addKnown(seed.key, seed.artist, seed.title);
  }
  const prompt = parsePrompt(s.prompt);
  // Fishing a collection: the whole collection shapes the station, not just the sampled bait.
  const fromCollection = s.collectionId ? await collectionProfileSongs(s, deps, timeLeft) : [];
  s.profile = buildProfile([...s.seedFeatures, ...fromCollection], prompt);

  // Candidate-generation tasks
  const tasks: Task[] = [];
  for (const seed of s.seeds) {
    tasks.push({ kind: "simTracks", artist: seed.artist, title: seed.title });
    tasks.push({ kind: "simArtists", artist: seed.artist });
    if (seed.artistDeezerId) {
      tasks.push({ kind: "dzRelated", id: seed.artistDeezerId });
      tasks.push({ kind: "dzRadio", id: seed.artistDeezerId });
    }
  }
  // Top station styles (and prompt words) as Last.fm tags. Page 2+ skips the most-played radio staples.
  const styleTags = Object.entries(s.profile.style).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
  for (const tag of [...new Set([...styleTags, ...prompt.terms.slice(0, 2)])]) {
    tasks.push({ kind: "tagTop", tag, page: 2 + (s.recast ?? 0) }); // each recast fishes deeper in the charts
  }
  if (s.profile.en.length) tasks.push({ kind: "enGenres" });
  s.tasks = tasks;
  s.stage = "candidates";
  s.message = "Casting out";
}

/* ---------------- candidates: gather a wide pool ---------------- */

async function stageCandidates(s: SessionState, deps: Deps, timeLeft: () => number) {
  const src = deps.sources;
  const known = await deps.store.knownKeys();
  // Skip songs you tossed before and songs from earlier casts with this bait.
  for (const f of await deps.store.allFeedback()) if (f.verdict === "no") known.add(f.songKey);
  for (const k of s.avoid ?? []) known.add(k);
  if (s.collectionId) {
    for (const x of await deps.store.collectionSongs(s.collectionId)) known.add(x.songKey);
    for (const x of await deps.store.collectionTosses(s.collectionId)) known.add(x.songKey);
  }
  const blocked = await deps.store.blockedArtists();
  const seedKeys = new Set(s.seeds.map((x) => x.key));
  const byKey = new Map(s.stubs.map((x) => [x.key, x]));

  const add = (artist: string, title: string, coSim: number, via: string) => {
    if (!artist || !title) return;
    const key = songKey(artist, title);
    if (seedKeys.has(key) || known.has(key) || blocked.has(normalizeName(artist))) return;
    const ex = byKey.get(key);
    if (ex) {
      ex.coSim = Math.max(ex.coSim, coSim);
      if (!ex.via.includes(via)) ex.via.push(via);
      return;
    }
    if (byKey.size >= MAX_STUBS) return;
    const stub: CandidateStub = { key, artist, title, coSim, via: [via] };
    byKey.set(key, stub);
    s.stubs.push(stub);
  };

  const run = async (task: Task) => {
    switch (task.kind) {
      case "simTracks":
        for (const t of await src.similarTracks(task.artist, task.title, 60).catch(() => [])) add(t.artist, t.title, t.match, "similar song");
        break;
      case "simArtists":
        for (const a of (await src.similarArtists(task.artist, 12).catch(() => [])).slice(0, 10))
          s.tasks.push({ kind: "artistTop", artist: a.name, coSim: 0.8 * a.match, via: "similar artist" });
        break;
      case "artistTop": {
        // Skip each artist's #1 song (usually the radio hit) and take the next ones.
        const tops = await src.artistTopTracks(task.artist, 8).catch(() => []);
        for (const t of tops.slice(1, 6)) add(task.artist, t.title, task.coSim, task.via);
        break;
      }
      case "tagTop":
        for (const t of await src.tagTopTracks(task.tag, task.page, 50).catch(() => [])) add(t.artist, t.title, 0.3, `tag: ${task.tag}`);
        break;
      case "dzRelated":
        // Deezer lists related artists strongest first.
        (await src.deezerRelatedArtists(task.id, 12).catch(() => [])).slice(0, 10).forEach((a, i) =>
          s.tasks.push({ kind: "dzTop", id: a.id, name: a.name, coSim: Math.max(0.35, 0.75 - 0.04 * i) }),
        );
        break;
      case "dzTop":
        for (const t of (await src.deezerArtistTop(task.id, 7).catch(() => [])).slice(1)) add(t.artist, t.title, task.coSim, "related artist");
        break;
      case "dzRadio":
        for (const t of await src.deezerArtistRadio(task.id, 40).catch(() => [])) add(t.artist, t.title, 0.55, "artist radio");
        break;
      case "enGenres": {
        const artists = await deps.store.enArtistsInGenres(s.profile?.en ?? [], 25);
        for (const a of artists) s.tasks.push({ kind: "artistTop", artist: a, coSim: 0.4, via: "every noise genre" });
        break;
      }
    }
  };

  // A few workers in parallel; each service keeps its own pace.
  const worker = async () => {
    while (s.tasks.length && timeLeft() > 2500) {
      const task = s.tasks.shift()!;
      await run(task);
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  if (s.tasks.length === 0) {
    s.stage = "prefilter";
    s.message = `Casting out: ${s.stubs.length} songs in the water`;
  }
}

/* ---------------- prefilter: cheap artist-level check to pick who gets full enrichment ---------------- */

async function stagePrefilter(s: SessionState, deps: Deps, timeLeft: () => number) {
  const p = s.profile!;
  const artists = [...new Map(s.stubs.map((x) => [normalizeName(x.artist), x.artist])).entries()]
    .sort((a, b) => bestCo(s, b[0]) - bestCo(s, a[0]))
    .slice(0, MAX_PREFILTER_ARTISTS);

  const todo = artists.filter(([k]) => !(k in s.artistTags));
  const worker = async () => {
    while (todo.length && timeLeft() > 2000) {
      const [k, name] = todo.shift()!;
      s.artistTags[k] = await deps.sources.artistTags(name).catch(() => []);
    }
  };
  await Promise.all([worker(), worker()]);
  if (todo.length) {
    s.message = `Sorting the tackle: ${Object.keys(s.artistTags).length} of ${artists.length} artists checked`;
    return;
  }

  const pv = unit(merge(merge({}, p.genre), p.style));
  const excluded = new Set(p.excludeArtists);
  for (const stub of s.stubs) {
    const k = normalizeName(stub.artist);
    const tags = s.artistTags[k];
    let fit = 0.5; // unknown artists are neither rewarded nor punished
    if (tags && tags.length) {
      const v: Record<string, number> = {};
      const max = Math.max(...tags.map((t) => t.count), 1);
      for (const t of tags) {
        const c = classifyTag(t.name, stub.artist);
        if (c && c.layer !== "mood") addTo(v, c.tag, t.count / max);
      }
      fit = cosine(unit(v), pv);
    }
    stub.pre = excluded.has(k) ? -1 : 0.6 * fit + 0.4 * stub.coSim;
  }
  // Rank, then cap per artist so one artist cannot eat the enrichment budget.
  const perArtist: Record<string, number> = {};
  const limit = deps.enrichLimit ?? config.enrichLimit;
  s.queue = [...s.stubs]
    .filter((x) => (x.pre ?? 0) > 0.15)
    .sort((a, b) => (b.pre ?? 0) - (a.pre ?? 0))
    .filter((x) => {
      const a = normalizeName(x.artist);
      perArtist[a] = (perArtist[a] ?? 0) + 1;
      return perArtist[a] <= 3;
    })
    .slice(0, limit)
    .map((x) => x.key);
  s.stage = "enrich";
  s.message = "Waiting for a bite";
}

function bestCo(s: SessionState, artistKey: string): number {
  let best = 0;
  for (const x of s.stubs) if (normalizeName(x.artist) === artistKey) best = Math.max(best, x.coSim);
  return best;
}

/* ---------------- enrich: full features for the shortlisted songs ---------------- */

async function stageEnrich(s: SessionState, deps: Deps, timeLeft: () => number) {
  const enLoaded = await deps.store.enLoaded();
  const stubs = new Map(s.stubs.map((x) => [x.key, x]));
  const roundSize = deps.roundSize ?? config.roundSize;

  const worker = async () => {
    while (s.queue.length && timeLeft() > 6000) {
      const key = s.queue.shift()!;
      const stub = stubs.get(key);
      if (!stub) continue;
      const doneCount = Object.keys(s.enriched).length;
      const f = await enrichTrack(deps.sources, deps.store, stub, undefined, { credits: doneCount < CREDIT_LIMIT, enLoaded }).catch(() => null);
      if (f) s.enriched[key] = f;
      else s.failed.push(key);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  const count = Object.keys(s.enriched).length;
  if (s.stage === "enrich") {
    s.message = `Waiting for a bite: ${count} songs inspected`;
    const playable = Object.values(s.enriched).filter((t) => t.deezerId).length;
    const ready = (count >= Math.max(roundSize * 3, 24) && playable >= roundSize * 2) || s.queue.length === 0;
    if (ready) await buildRound(s, deps);
  }
}

/**
 * For collection casts: the collection's songs as profile vectors. Songs the app has not analyzed yet
 * (for example, imported ones) get analyzed a few at a time, and the results are saved back.
 */
async function collectionProfileSongs(s: SessionState, deps: Deps, timeLeft: () => number): Promise<TrackFeatures[]> {
  const id = s.collectionId!;
  const songs = await deps.store.collectionSongs(id);
  const enLoaded = await deps.store.enLoaded();
  // Save what we just learned about the bait songs.
  for (const f of s.seedFeatures) {
    const row = songs.find((x) => x.songKey === f.key);
    if (row && !row.features && (Object.keys(f.style).length || Object.keys(f.genre).length)) {
      row.features = { genre: f.genre, style: f.style, mood: f.mood };
      row.year = f.year ?? row.year;
      await deps.store.updateCollectionSongFeatures(id, f.key, { features: row.features, year: row.year, deezerId: f.deezerId, cover: f.cover });
    }
  }
  let budget = 6;
  for (const row of songs) {
    if (row.features || budget <= 0 || timeLeft() < 6000) continue;
    budget--;
    const f = await enrichTrack(deps.sources, deps.store, { artist: row.artist, title: row.title, coSim: 1, via: ["collection"] }, undefined, {
      credits: false,
      enLoaded,
    }).catch(() => null);
    if (f) {
      row.features = { genre: f.genre, style: f.style, mood: f.mood };
      await deps.store.updateCollectionSongFeatures(id, row.songKey, {
        features: row.features,
        year: f.year ?? null,
        deezerId: f.deezerId ?? null,
        cover: f.cover ?? null,
      });
    }
  }
  const seedKeys = new Set(s.seedFeatures.map((f) => f.key));
  return songs
    .filter((x) => x.features && !seedKeys.has(x.songKey))
    .map((x) => ({
      ...emptyFeatures({ key: x.songKey, artist: x.artist, title: x.title, year: x.year ?? undefined }),
      genre: x.features!.genre,
      style: x.features!.style,
      mood: x.features!.mood,
    }));
}

async function loadTaste(store: Store, s?: SessionState): Promise<Taste | undefined> {
  if (s?.collectionId) return collectionTaste(store, s.collectionId);
  return globalTaste(store);
}

/** A collection's taste: its songs are the likes, its tosses the dislikes; Trophy / Toss far artists apply everywhere. */
async function collectionTaste(store: Store, id: string): Promise<Taste | undefined> {
  const [songs, tosses, global] = await Promise.all([store.collectionSongs(id), store.collectionTosses(id), globalTaste(store)]);
  const vec = (f: { genre: Record<string, number>; style: Record<string, number> }) => merge(merge({}, f.genre), f.style);
  const pos = songs.filter((x) => x.features).map((x) => vec(x.features!));
  const neg = tosses.filter((x) => x.features).flatMap((x) => Array(x.strong ? 2 : 1).fill(vec(x.features!)));
  if (pos.length + neg.length === 0) return global;
  return {
    pos: mean(pos),
    neg: mean(neg),
    count: pos.length + neg.length,
    favorArtists: global?.favorArtists ?? new Set(),
    avoidArtists: new Set([...(global?.avoidArtists ?? []), ...tosses.filter((x) => x.strong).map((x) => normalizeName(x.artist))]),
  };
}

async function globalTaste(store: Store): Promise<Taste | undefined> {
  const rows = await store.allFeedback();
  const vec = (r: (typeof rows)[number]) => merge(merge({}, r.features?.genre ?? {}), r.features?.style ?? {});
  const times = (r: (typeof rows)[number]) => (r.features?.strength === 2 ? 2 : 1);
  const pos = rows.filter((r) => (r.verdict === "yes" || r.verdict === "known") && r.features).flatMap((r) => Array(times(r)).fill(vec(r)));
  const neg = rows.filter((r) => r.verdict === "no" && r.features).flatMap((r) => Array(times(r)).fill(vec(r)));
  const strongArtists = (v: string) => new Set(rows.filter((r) => r.verdict === v && r.features?.strength === 2).map((r) => normalizeName(r.artist)));
  if (pos.length + neg.length === 0) return undefined;
  return { pos: mean(pos), neg: mean(neg), count: pos.length + neg.length, favorArtists: strongArtists("yes"), avoidArtists: strongArtists("no") };
}

async function context(s: SessionState, deps: Deps, profile = s.profile!) {
  const pool = Object.values(s.enriched);
  const enInfo = await deps.store.enGenreInfo([...new Set([...profile.en, ...pool.flatMap((t) => t.en)])]);
  return { pool, ctx: buildContext(profile, [...pool, ...s.seedFeatures], enInfo, await loadTaste(deps.store, s)) };
}

async function buildRound(s: SessionState, deps: Deps) {
  const roundSize = deps.roundSize ?? config.roundSize;
  const { pool, ctx } = await context(s, deps);
  const scored = scorePool(pool, ctx, roundSize * 2);
  for (const x of scored) s.why[x.t.key] = x.s.reasons.filter((r) => !r.startsWith("outside")).slice(0, 2);
  s.round = pickDiverse(scored, roundSize, { requirePreview: true }).map((x) => x.t.key);
  // Only songs that can play a preview are dealt. A short hand beats a silent card.
  s.stage = "round";
  s.message = s.round.length ? "Fish on. Keep or toss." : "No bites this time. Try different seeds.";
}

/* ---------------- final: apply keep/toss, score everything, build the playlist ---------------- */

async function stageFinal(s: SessionState, deps: Deps, now: () => number) {
  s.finalStartedAt ??= now();
  if (s.queue.length && now() - s.finalStartedAt < FINAL_WAIT_MS) {
    s.message = `Reeling in: ${s.queue.length} songs still on the line`;
    return;
  }
  const { kept, tossed, profile } = feedbackSoFar(s);

  const { pool, ctx } = await context(s, deps, profile);
  const tossedArtists = new Set(tossed.map((t) => normalizeName(t.artist)));
  const exclude = new Set([...s.round.filter((k) => s.verdicts[k] !== "yes"), ...(await deps.store.knownKeys())]);
  for (const t of pool) if (tossedArtists.has(normalizeName(t.artist))) exclude.add(t.key);
  kept.forEach((t) => exclude.add(t.key));

  const size = deps.playlistSize ?? config.playlistSize;
  const scored = scorePool(pool, ctx, size);
  const keptKeys = [...new Set(kept.map((t) => t.key))];
  const fillCount = Math.max(0, size - keptKeys.length);
  const ranked = pickDiverse(scored, fillCount + 20, { exclude }); // extra songs kept in reserve for refills
  for (const x of ranked) s.why[x.t.key] = x.s.reasons.slice(0, 2);
  s.playlist = [...keptKeys, ...ranked.slice(0, fillCount).map((x) => x.t.key)];
  s.reserve = ranked.slice(fillCount).map((x) => x.t.key);
  s.profile = profile;
  s.stage = "done";
  s.message = `Your catch: ${s.playlist.length} songs`;
}

/** Everything answered so far, across all hands. Strong answers count twice in the averages. */
function feedbackSoFar(s: SessionState) {
  const pick = (...v: Verdict[]) =>
    s.round
      .filter((k) => v.includes(s.verdicts[k]))
      .flatMap((k) => (s.strong?.[k] ? [k, k] : [k]))
      .map((k) => s.enriched[k])
      .filter(Boolean);
  const kept = pick("yes");
  const tossed = pick("no", "known_no");
  // Songs you already know and like steer the station too, but stay out of the playlist.
  // "Not for this" steers this station away from the sound without pushing the artist out.
  const profile = applyFeedback(s.profile!, [...kept, ...pick("known")], [...tossed, ...pick("skip")]);
  return { kept, tossed, profile };
}

/* ---------------- another round: deal a new hand from the updated station ---------------- */

export async function dealAnotherRound(s: SessionState, deps: Deps): Promise<SessionState> {
  if (s.stage !== "round") throw new Error("Finish this hand first");
  const now = deps.now ?? Date.now;
  const start = now();
  const budget = deps.budgetMs ?? config.workBudgetMs;
  if (s.queue.length) await stageEnrich(s, deps, () => budget - (now() - start)); // keep fishing a little

  const roundSize = deps.roundSize ?? config.roundSize;
  const { tossed, profile } = feedbackSoFar(s);
  const { pool, ctx } = await context(s, deps, profile);
  const exclude = new Set([...s.round, ...(await deps.store.knownKeys())]);
  const tossedArtists = new Set(tossed.map((t) => normalizeName(t.artist)));
  for (const t of pool) if (tossedArtists.has(normalizeName(t.artist))) exclude.add(t.key);

  const scored = scorePool(pool, ctx, roundSize * 2);
  for (const x of scored) if (!exclude.has(x.t.key)) s.why[x.t.key] = x.s.reasons.filter((r) => !r.startsWith("outside")).slice(0, 2);
  const picked = pickDiverse(scored, roundSize, { requirePreview: true, exclude }).map((x) => x.t.key);
  const next = picked; // only playable songs; a short hand beats a silent card
  s.roundStart = s.round.length;
  s.round.push(...next);
  s.hands = (s.hands ?? 1) + 1;
  s.message = next.length ? "Fresh hand. Keep or toss." : "These waters are fished out. Reel in or recast.";
  await deps.store.saveSession(s);
  return s;
}

/* ---------------- throw a song off the finished playlist ---------------- */

export async function removeFromPlaylist(s: SessionState, key: string, verdict: "no" | "known", store: Store): Promise<SessionState> {
  if (s.stage !== "done" || !s.playlist.includes(key)) throw new Error("That song is not in this playlist");
  const t = s.enriched[key];
  if (t) {
    await store.addFeedback(s.id, { songKey: key, artist: t.artist, title: t.title, verdict, features: { genre: t.genre, style: t.style, mood: t.mood } });
    if (verdict === "known") await store.addKnown(key, t.artist, t.title);
  }
  s.verdicts[key] = verdict;
  s.playlist = s.playlist.filter((k) => k !== key);
  // Refill from the reserve (skipping the thrown-back artist if it was a toss).
  const known = await store.knownKeys();
  const artist = t ? normalizeName(t.artist) : "";
  const reserve = s.reserve ?? [];
  const i = reserve.findIndex((k) => !known.has(k) && !s.playlist.includes(k) && !(verdict === "no" && s.enriched[k] && normalizeName(s.enriched[k].artist) === artist));
  if (i >= 0) {
    s.playlist.push(reserve[i]);
    reserve.splice(i, 1);
  }
  s.reserve = reserve;
  s.message = `Your catch: ${s.playlist.length} songs`;
  await store.saveSession(s);
  return s;
}

/* ---------------- feedback from the keep/toss round ---------------- */

export async function recordVerdict(s: SessionState, key: string, verdict: Verdict, store: Store, strong = false) {
  const t = s.enriched[key];
  if (!t || !s.round.includes(key)) throw new Error("That card is not in this round");
  s.verdicts[key] = verdict;
  const isStrong = strong && (verdict === "yes" || verdict === "no");
  (s.strong ??= {})[key] = isStrong;
  // "Not for this": a good song for another day. It only shapes this cast, so nothing is saved
  // to your overall taste, your known songs, or the collection.
  if (verdict === "skip") return;
  const features = { genre: t.genre, style: t.style, mood: t.mood };

  if (s.collectionId) {
    // Fishing a collection: keeps (and songs you already have and like) go into it, tosses go on its own no-list.
    if (verdict === "yes" || verdict === "known") await store.addCollectionSongs(s.collectionId, [collectionSongFrom(t, verdict === "yes" ? "keep" : "caught")]);
    else await store.addCollectionToss(s.collectionId, { songKey: key, artist: t.artist, features, strong: isStrong });
    // Only Trophy / Toss far reach your overall taste.
    if (isStrong) await store.addFeedback(s.id, { songKey: key, artist: t.artist, title: t.title, verdict: verdict === "yes" ? "yes" : "no", features: { ...features, strength: 2 } });
  } else {
    // "Already threw back" is stored as a dislike; "already caught" as a known song you like.
    await store.addFeedback(s.id, {
      songKey: key,
      artist: t.artist,
      title: t.title,
      verdict: verdict === "known_no" ? "no" : verdict,
      features: { ...features, ...(isStrong ? { strength: 2 } : {}) },
    });
  }
  if (verdict !== "no") await store.addKnown(key, t.artist, t.title);
}

/* ---------------- back: take back the last answer (a few per day) ---------------- */

export const BACKS_PER_DAY = 3;

function backKey(now = new Date()) {
  // The day turns over at midnight Central time.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(now);
  return `backs:${day}`;
}

export async function backsLeft(store: Store): Promise<number> {
  const used = (await store.cacheGet<number>(backKey())) ?? 0;
  return Math.max(0, BACKS_PER_DAY - used);
}

/** Undo one card's answer and everything it saved. Uses one of the day's backs. */
export async function undoVerdict(s: SessionState, key: string, store: Store, unblock = false): Promise<number> {
  const v = s.verdicts[key];
  const t = s.enriched[key];
  if (!v || !t || !s.round.includes(key)) throw new Error("Nothing to take back on that card");
  const left = await backsLeft(store);
  if (left <= 0) throw new Error("No backs left today");
  const strong = !!s.strong?.[key];
  delete s.verdicts[key];
  if (s.strong) delete s.strong[key];
  if (v !== "skip") {
    if (s.collectionId) {
      if (v === "yes" || v === "known") await store.removeCollectionSong(s.collectionId, key);
      else await store.removeCollectionToss(s.collectionId, key);
      if (strong) await store.removeFeedback(s.id, key);
    } else await store.removeFeedback(s.id, key);
    if (v !== "no") await store.removeKnown(key);
  }
  if (unblock) await store.unblockArtist(normalizeName(t.artist));
  await store.saveSession(s);
  await store.cacheSet(backKey(), BACKS_PER_DAY - left + 1, 2 * 86_400);
  return left - 1;
}

export function collectionSongFrom(t: TrackFeatures, source: string): CollectionSong {
  return {
    songKey: t.key,
    artist: t.artist,
    title: t.title,
    album: t.album ?? null,
    year: t.year ?? null,
    cover: t.cover ?? null,
    deezerId: t.deezerId ?? null,
    artistDeezerId: t.artistDeezerId ?? null,
    features: { genre: t.genre, style: t.style, mood: t.mood },
    source,
  };
}

export function emptyFeatures(ref: TrackRef): TrackFeatures {
  return { ...ref, genre: {}, style: {}, mood: {}, artistStyle: {}, en: [], enInferred: false, credits: [], coSim: 1, via: ["seed"] };
}

/** What the browser gets back (no internal vectors). */
export function publicView(s: SessionState) {
  const card = (key: string) => {
    const t = s.enriched[key];
    if (!t) return null;
    // Deezer preview links expire after a few minutes, so cards point at /api/preview, which fetches a fresh one on play.
    const preview = t.deezerId ? `/api/preview/${t.deezerId}` : null;
    return { key, title: t.title, artist: t.artist, album: t.album, year: t.year, preview, cover: t.cover, verdict: s.verdicts[key] ?? null, strong: !!s.strong?.[key], why: s.why?.[key] ?? [] };
  };
  const progress =
    s.stage === "done" ? 1 : s.stage === "round" ? 0.75 : s.stage === "enrich" ? 0.4 + 0.35 * Math.min(1, Object.keys(s.enriched).length / 24) : s.stage === "prefilter" ? 0.3 : s.stage === "candidates" ? 0.15 : 0.05;
  return {
    id: s.id,
    stage: s.stage,
    message: s.message,
    error: s.error,
    progress,
    seeds: s.seeds,
    prompt: s.prompt,
    recast: s.recast ?? 0,
    collectionId: s.collectionId ?? null,
    collectionName: s.collectionName ?? null,
    round: s.stage === "round" || s.stage === "final" || s.stage === "done" ? s.round.slice(s.roundStart ?? 0).map(card).filter(Boolean) : [],
    hand: s.hands ?? 1,
    keptBefore: s.round.slice(0, s.roundStart ?? 0).filter((k) => s.verdicts[k] === "yes").length,
    reserveLeft: s.reserve?.length ?? 0,
    playlist: s.stage === "done" ? s.playlist.map(card).filter(Boolean) : [],
    finalRequested: s.finalRequested,
  };
}
