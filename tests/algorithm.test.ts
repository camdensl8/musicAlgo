import { describe, expect, it } from "vitest";
import { enrichTrack } from "@/lib/enrich";
import { advance, backsLeft, dealAnotherRound, newSession, publicView, recordVerdict, removeFromPlaylist, undoVerdict } from "@/lib/pipeline";
import { buildProfile } from "@/lib/profile";
import { parsePrompt } from "@/lib/prompt";
import { buildContext, enSimilarity, scorePool, scoreTrack } from "@/lib/score";
import { MemoryStore } from "@/lib/store";
import { classifyTag, decadeOf, normalizeName, songKey } from "@/lib/tags";
import type { TrackFeatures } from "@/lib/types";
import { applyIdf, cosine } from "@/lib/vectors";
import { fakeSources, seed, tracks } from "@/lib/demo-fixtures";

describe("tags", () => {
  it("sorts tags into layers and drops junk", () => {
    expect(classifyTag("Jazz")).toEqual({ tag: "jazz", layer: "genre" });
    expect(classifyTag("Vocal Jazz")).toEqual({ tag: "vocal jazz", layer: "style" });
    expect(classifyTag("smooth")?.layer).toBe("mood");
    expect(classifyTag("seen live")).toBeNull();
    expect(classifyTag("60s")).toBeNull();
    expect(classifyTag("Frank Sinatra", "Frank Sinatra")).toBeNull();
    expect(classifyTag("Hip-Hop")).toEqual({ tag: "hip hop", layer: "genre" });
  });
  it("normalizes names and song keys", () => {
    expect(normalizeName("The Beatles")).toBe("beatles");
    expect(songKey("Frank Sinatra", "Fly Me to the Moon (Remastered 2008)")).toBe(songKey("frank sinatra", "Fly Me To The Moon"));
    expect(decadeOf("1960s")).toBe(1960);
    expect(decadeOf("50's")).toBe(1950);
  });
});

describe("vectors", () => {
  it("cosine and rarity weighting", () => {
    expect(cosine({ a: 1 }, { a: 2 })).toBeCloseTo(1);
    expect(cosine({ a: 1 }, { b: 1 })).toBe(0);
    const df = { common: 9, rare: 1 };
    const v = applyIdf({ common: 1, rare: 1 }, df, 10);
    expect(v.rare).toBeGreaterThan(v.common);
  });
});

describe("prompt parsing", () => {
  it("finds decades, moods, exclusions and obscurity", () => {
    const p = parsePrompt("late night smoky 50s and 60s crooners, deep cuts, no ballads");
    expect(p.decades).toEqual([1950, 1960]);
    expect(p.moods).toContain("late night");
    expect(p.excludeTags).toContain("ballad");
    expect(p.obscurity).toBe(1);
    expect(p.terms).toContain("crooner");
  });
});

async function feature(artist: string, title: string, coSim: number): Promise<TrackFeatures> {
  const f = await enrichTrack(fakeSources(), new MemoryStore(), { artist, title, coSim, via: ["test"] }, undefined, { credits: true, enLoaded: false });
  if (!f) throw new Error(`no features for ${artist} - ${title}`);
  return f;
}

describe("Tony Bennett station", () => {
  it("uses the original release year, not the reissue year", async () => {
    const f = await feature("Frank Sinatra", "Fly Me to the Moon", 0.9);
    expect(f.year).toBe(1964);
  });

  it("gates out Marvin Gaye, keeps the crooners, and penalizes the one-hit novelty", async () => {
    const seedF = await feature("Tony Bennett", "The Way You Look Tonight", 1);
    const profile = buildProfile([seedF], parsePrompt(""));
    const pool = await Promise.all([
      feature("Frank Sinatra", "Fly Me to the Moon", 0.9),
      feature("Dean Martin", "Ain't That a Kick in the Head", 0.8),
      feature("Nat King Cole", "Unforgettable", 0.7),
      feature("Vic Damone", "On the Street Where You Live", 0.5),
      feature("Marvin Gaye", "What's Going On", 0.6),
      feature("Novelty Nick", "Crooner Novelty Hit", 0.55),
    ]);
    const ctx = buildContext(profile, [...pool, seedF]);
    const by = Object.fromEntries(pool.map((t) => [t.artist, scoreTrack(t, ctx)]));

    expect(by["Marvin Gaye"].passed).toBe(false);
    for (const a of ["Frank Sinatra", "Dean Martin", "Nat King Cole", "Vic Damone"]) expect(by[a].passed).toBe(true);
    // Shared arranger is noticed (seed and Summer Wind share none here, but Nat King Cole / Dean Martin share Nelson Riddle with each other, not the seed)
    expect(by["Novelty Nick"].tacky).toBeGreaterThan(by["Vic Damone"].tacky);
    expect(by["Novelty Nick"].total).toBeLessThan(by["Vic Damone"].total);

    const ranked = scorePool(pool, ctx, 3).filter((x) => x.s.passed).map((x) => x.t.artist);
    expect(ranked).not.toContain("Marvin Gaye");
    expect(ranked[0]).toBe("Frank Sinatra");
  });

  it("Every Noise distance: neighbors score high, far genres low", () => {
    const info = {
      "adult standards": { genre: "adult standards", x: 0.5, y: 0.6 },
      "easy listening": { genre: "easy listening", x: 0.52, y: 0.61 },
      "classic soul": { genre: "classic soul", x: 0.2, y: 0.3 },
    };
    const near = enSimilarity(["easy listening"], ["adult standards"], info, 1)!;
    const far = enSimilarity(["classic soul"], ["adult standards"], info, 1)!;
    expect(near).toBeGreaterThan(0.9);
    expect(far).toBeLessThan(0.01);
    expect(enSimilarity([], ["adult standards"], info, 1)).toBeNull();
  });
});

describe("era filter", () => {
  it("a guessed (reissue) seed year does not wipe out the station", async () => {
    const store = new MemoryStore();
    // deezerId 1 is unknown to the fixtures, so the seed's year falls back to a reissue-looking guess
    let s = newSession("era-1", "", [{ key: "x", title: "The Way You Look Tonight", artist: "Tony Bennett", deezerId: 1 }]);
    for (let i = 0; i < 5 && s.stage !== "round"; i++) s = await advance(s, { sources: fakeSources(), store, roundSize: 4 });
    expect(s.profile?.yearSoft).toBe(true);
    expect(s.round.length).toBeGreaterThan(0);
  });
});

describe("prompt exclusions", () => {
  it("'no christmas' drops holiday songs by title and album even without tags", async () => {
    const p = parsePrompt("crooners no christmas");
    const profile = buildProfile([await feature("Tony Bennett", "The Way You Look Tonight", 1)], p);
    const base = await feature("Dean Martin", "Volare", 2);
    const ctx = buildContext(profile, [base]);
    const mk = (title: string, album?: string): TrackFeatures => ({ ...base, key: songKey("Dean Martin", title), title, album });
    expect(scoreTrack(mk("Let It Snow! Let It Snow! Let It Snow!"), ctx).passed).toBe(false);
    expect(scoreTrack(mk("White Christmas"), ctx).passed).toBe(false);
    expect(scoreTrack(mk("Marshmallow World", "Christmas with Dino"), ctx).passed).toBe(false);
    expect(scoreTrack(mk("Volare"), ctx).passed).toBe(true);
  });
});

describe("back and not-for-this", () => {
  it("Back undoes a keep, and only 3 backs a day", async () => {
    const store = new MemoryStore();
    let s = newSession("back-1", "crooners", [seed]);
    for (let i = 0; i < 10 && s.stage !== "round"; i++) s = await advance(s, { sources: fakeSources(), store, roundSize: 4 });
    const [a, b] = s.round;
    await recordVerdict(s, a, "yes", store);
    expect((await store.allFeedback()).some((f) => f.songKey === a)).toBe(true);
    expect(await undoVerdict(s, a, store)).toBe(2);
    expect(s.verdicts[a]).toBeUndefined();
    expect((await store.allFeedback()).some((f) => f.songKey === a)).toBe(false);
    expect((await store.knownKeys()).has(a)).toBe(false);
    for (let i = 0; i < 2; i++) {
      await recordVerdict(s, b, "no", store);
      await undoVerdict(s, b, store);
    }
    expect(await backsLeft(store)).toBe(0);
    await recordVerdict(s, b, "no", store);
    await expect(undoVerdict(s, b, store)).rejects.toThrow(/No backs left/);
  });
  it("Not for this saves nothing outside the cast", async () => {
    const store = new MemoryStore();
    let s = newSession("skip-1", "crooners", [seed]);
    for (let i = 0; i < 10 && s.stage !== "round"; i++) s = await advance(s, { sources: fakeSources(), store, roundSize: 4 });
    const knownBefore = (await store.knownKeys()).size; // the bait itself counts as known
    await recordVerdict(s, s.round[0], "skip", store);
    expect(await store.allFeedback()).toHaveLength(0);
    expect((await store.knownKeys()).size).toBe(knownBefore);
    expect(s.verdicts[s.round[0]]).toBe("skip");
  });
});

describe("no bites fallback", () => {
  it("deals something when the bait's genres match nothing in the pool", async () => {
    const seedF = await feature("Tony Bennett", "The Way You Look Tonight", 1);
    const odd: TrackFeatures = { ...seedF, genre: { "zydeco": 1 }, style: { "cajun": 1 }, en: [] };
    const profile = buildProfile([odd], parsePrompt(""));
    const pool = [await feature("Dean Martin", "Volare", 0.8), await feature("Frank Sinatra", "Summer Wind", 0.7)];
    const scored = scorePool(pool, buildContext(profile, [...pool, odd]), 4);
    expect(scored.filter((x) => x.s.passed).length).toBeGreaterThan(0);
  });
});

describe("one song, no prompt", () => {
  it("still deals cards when the bait has no genre or style data", async () => {
    const store = new MemoryStore();
    const base = fakeSources();
    const bare = songKey(seed.artist, seed.title);
    // The seed's tag sources all come back empty (MusicBrainz down, Discogs miss, no Last.fm).
    const sources = {
      ...base,
      async trackInfo(a: string, t: string) {
        return songKey(a, t) === bare ? null : base.trackInfo(a, t);
      },
      async artistTags(a: string) {
        return normalizeName(a) === normalizeName(seed.artist) ? [] : base.artistTags(a);
      },
      async mbByIsrc() {
        return null;
      },
      async discogsSearch(a: string, t: string) {
        return songKey(a, t) === bare ? null : base.discogsSearch(a, t);
      },
    };
    let s = newSession("one-1", "", [seed]);
    for (let i = 0; i < 10 && s.stage !== "round"; i++) s = await advance(s, { sources, store, roundSize: 4 });
    expect(s.stage).toBe("round");
    expect(s.round.length).toBeGreaterThan(0);
  });
});

describe("pipeline end to end", () => {
  it("builds a round, takes keep/toss, and produces a playlist without tossed artists", async () => {
    const store = new MemoryStore();
    const deps = { sources: fakeSources(), store, budgetMs: 60_000, roundSize: 4, playlistSize: 8, enrichLimit: 30 };
    let s = newSession("test-1", "crooners", [seed]);
    for (let i = 0; i < 10 && s.stage !== "round"; i++) s = await advance(s, deps);
    expect(s.stage).toBe("round");
    const view = publicView(s);
    expect(view.round.length).toBeGreaterThan(0);
    const roundArtists = view.round.map((c) => c!.artist);
    // Every card can play: previews go through /api/preview so the link is fresh.
    for (const c of view.round) expect(c!.preview).toMatch(/^\/api\/preview\/\d+$/);
    expect(roundArtists).not.toContain("Marvin Gaye");

    // Keep the first card, toss the second, already know the third.
    const [k1, k2, k3] = s.round;
    await recordVerdict(s, k1, "yes", store, true); // Trophy
    if (k2) await recordVerdict(s, k2, "no", store, true); // Toss far
    if (k3) await recordVerdict(s, k3, "known", store);
    const k4 = s.round[3];
    if (k4) await recordVerdict(s, k4, "known_no", store);
    s.finalRequested = true;
    s.stage = "final";
    for (let i = 0; i < 10 && s.stage !== "done"; i++) s = await advance(s, deps);
    expect(s.stage).toBe("done");

    const playlist = publicView(s).playlist.map((c) => c!);
    expect(playlist[0].key).toBe(k1); // kept songs lead
    const tossedArtist = k2 ? s.enriched[k2].artist : null;
    if (tossedArtist) expect(playlist.some((c) => c.artist === tossedArtist)).toBe(false);
    expect(playlist.some((c) => c.artist === "Marvin Gaye")).toBe(false);
    if (k3) expect(playlist.some((c) => c.key === k3)).toBe(false);
    if (k4) {
      expect(playlist.some((c) => c.key === k4)).toBe(false);
      expect(store.feedback.find((f) => f.songKey === k4)?.verdict).toBe("no"); // counts as a dislike
      expect((await store.knownKeys()).has(k4)).toBe(true); // and never comes back
    }
    expect(new Set(playlist.map((c) => c.key)).size).toBe(playlist.length);

    // Trophy / Toss far are stored with double strength and remembered per artist.
    expect(store.feedback.find((f) => f.songKey === k1)?.features?.strength).toBe(2);
    expect(publicView(s).playlist[0]?.strong).toBe(true);

    // Known songs are remembered for next time.
    const known = await store.knownKeys();
    expect(known.has(seed.key)).toBe(true);
    expect(known.has(k1)).toBe(true);
    expect(tracks.length).toBeGreaterThan(10);
  });
});

describe("without Last.fm", () => {
  it("still builds a crooner round from Deezer radio, MusicBrainz and Discogs", async () => {
    const base = fakeSources();
    const radio = [
      ["Frank Sinatra", "Fly Me to the Moon"],
      ["Dean Martin", "Ain't That a Kick in the Head"],
      ["Nat King Cole", "Unforgettable"],
      ["Marvin Gaye", "What's Going On"],
      ["Frank Sinatra", "Summer Wind"],
      ["Frank Sinatra", "Come Fly With Me"],
    ];
    const noLastfm = {
      ...base,
      similarTracks: async () => [],
      similarArtists: async () => [],
      artistTopTracks: async () => [],
      tagTopTracks: async () => [],
      artistTags: async () => [],
      artistStats: async () => null,
      trackInfo: async () => null,
      deezerArtistRadio: async () => (await Promise.all(radio.map(([a, t]) => base.findTrack(a, t)))).filter((x) => x !== null),
    };
    const store = new MemoryStore();
    let s = newSession("nolfm", "", [seed]);
    for (let i = 0; i < 6 && s.stage !== "round"; i++) s = await advance(s, { sources: noLastfm, store, roundSize: 3 });
    expect(s.stage).toBe("round");
    const artists = s.round.map((k) => s.enriched[k].artist);
    expect(artists.length).toBeGreaterThan(0);
    expect(artists).not.toContain("Marvin Gaye");
  });
});

describe("recast with the same bait", () => {
  it("skips every song the earlier cast showed", async () => {
    const store = new MemoryStore();
    const deps = { sources: fakeSources(), store, roundSize: 3, playlistSize: 5 };
    let a = newSession("r1", "", [seed]);
    for (let i = 0; i < 6 && a.stage !== "round"; i++) a = await advance(a, deps);
    a.stage = "final";
    for (let i = 0; i < 6 && a.stage !== "done"; i++) a = await advance(a, deps);
    const shown = new Set([...a.round, ...a.playlist]);
    let b = newSession("r2", a.prompt, a.seeds, { avoid: [...shown], recast: 1 });
    for (let i = 0; i < 6 && b.stage !== "round"; i++) b = await advance(b, deps);
    for (const k of Object.keys(b.enriched)) expect(shown.has(k)).toBe(false);
  });
});

describe("another round and editing the catch", () => {
  it("deals a fresh hand without repeats or tossed artists, then refills the playlist after a throw-back", async () => {
    const store = new MemoryStore();
    const deps = { sources: fakeSources(), store, roundSize: 2, playlistSize: 4 };
    let s = newSession("more-1", "", [seed]);
    for (let i = 0; i < 6 && s.stage !== "round"; i++) s = await advance(s, deps);
    const [a, b] = s.round;
    await recordVerdict(s, a, "yes", store);
    await recordVerdict(s, b, "no", store);
    const tossedArtist = s.enriched[b].artist;

    s = await dealAnotherRound(s, deps);
    const hand2 = publicView(s).round.map((c) => c!);
    expect(publicView(s).hand).toBe(2);
    expect(publicView(s).keptBefore).toBe(1);
    expect(hand2.some((c) => c.key === a || c.key === b)).toBe(false);
    expect(hand2.some((c) => c.artist === tossedArtist)).toBe(false);

    s.stage = "final";
    for (let i = 0; i < 6 && s.stage !== "done"; i++) s = await advance(s, deps);
    expect(s.playlist[0]).toBe(a); // round-1 keeper still leads
    const before = s.playlist.length;
    const victim = s.playlist[s.playlist.length - 1];
    const reserveBefore = s.reserve?.length ?? 0;
    s = await removeFromPlaylist(s, victim, "no", store);
    expect(s.playlist).not.toContain(victim);
    if (reserveBefore > 0) expect(s.playlist.length).toBe(before); // refilled
    expect(store.feedback.find((f) => f.songKey === victim)?.verdict).toBe("no");
  });
});

describe("collections", () => {
  it("fishes a collection: its songs are bait and never come back; keeps go in; tosses stay local; export tracks new songs", async () => {
    const { parseImport, pickBait, exportText } = await import("@/lib/collections");
    const store = new MemoryStore();
    const col = await store.createCollection("Crooners");
    const pairs = parseImport('Track name,Artist name,Album\n"The Way You Look Tonight","Tony Bennett","Songbook"\n"Unforgettable","Nat King Cole","x"');
    expect(pairs).toEqual([
      { artist: "Tony Bennett", title: "The Way You Look Tonight" },
      { artist: "Nat King Cole", title: "Unforgettable" },
    ]);
    expect(parseImport("Dean Martin - Sway")).toEqual([{ artist: "Dean Martin", title: "Sway" }]);
    await store.addCollectionSongs(col.id, pairs.map((p) => ({ songKey: songKey(p.artist, p.title), ...p, source: "import" })));

    const deps = { sources: fakeSources(), store, roundSize: 3, playlistSize: 5 };
    let s = newSession("col-1", "", pickBait(await store.collectionSongs(col.id)), { collectionId: col.id, collectionName: col.name });
    for (let i = 0; i < 8 && s.stage !== "round"; i++) s = await advance(s, deps);
    expect(s.stage).toBe("round");
    const inCollection = new Set((await store.collectionSongs(col.id)).map((x) => x.songKey));
    for (const k of s.round) expect(inCollection.has(k)).toBe(false);

    const [k1, k2] = s.round;
    await recordVerdict(s, k1, "yes", store);
    if (k2) await recordVerdict(s, k2, "no", store);
    const after = await store.collectionSongs(col.id);
    expect(after.some((x) => x.songKey === k1 && x.source === "keep")).toBe(true);
    if (k2) {
      expect((await store.collectionTosses(col.id)).some((x) => x.songKey === k2)).toBe(true);
      expect(store.feedback.some((f) => f.songKey === k2)).toBe(false); // a normal toss stays with this collection
    }
    // Imported songs got analyzed for the station along the way.
    expect(after.filter((x) => x.features).length).toBeGreaterThan(0);

    // Export: everything is new at first; after exporting, only later additions are new.
    const fresh = (await store.collectionSongs(col.id)).filter((x) => !x.exportedAt);
    expect(fresh.length).toBe(after.length);
    await store.markExported(col.id, fresh.map((x) => x.songKey));
    expect((await store.listCollections())[0].newCount).toBe(0);
    expect(exportText(after.slice(0, 1))).toMatch(/ - /);
  });
});
