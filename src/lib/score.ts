/**
 * Scoring:
 *   gate:  0.3 cos(genre) + 0.7 cos(style) [+ Every Noise]   must clear the threshold (mood never gates)
 *   S(t) = 0.35 simAttr + 0.15 simPers + 0.20 simCo + 0.20 F(t) - 0.10 K(t)
 * See README "How the algorithm works" for the full math.
 */
import { weights } from "./config";
import { creditKey } from "./profile";
import type { EnGenre } from "./store";
import { normalizeName, normalizeTag } from "./tags";
import type { ScoreBreakdown, SparseVec, StationProfile, TrackFeatures } from "./types";
import { applyIdf, clamp, cosine, docFreq, isEmpty, merge, positive } from "./vectors";

export interface Taste {
  pos: SparseVec; // average of everything you have kept (Trophies count double)
  neg: SparseVec; // average of everything you have tossed (Toss far counts double)
  count: number;
  favorArtists: Set<string>; // artists you have given a Trophy
  avoidArtists: Set<string>; // artists you have tossed far
}

export interface ScoreContext {
  profile: StationProfile;
  df: { genre: Record<string, number>; style: Record<string, number>; mood: Record<string, number> };
  n: number;
  pGenre: SparseVec;
  pStyle: SparseVec;
  pMood: SparseVec;
  enInfo: Record<string, EnGenre>;
  enScale: number; // map width used to normalize distances
  depthMedian: number; // median plays-per-listener in the pool
  taste?: Taste;
  gateThreshold: number;
}

const median = (xs: number[]): number => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Build everything that depends on the whole pool (rarity weights, medians) once per scoring pass. */
export function buildContext(
  profile: StationProfile,
  pool: TrackFeatures[],
  enInfo: Record<string, EnGenre> = {},
  taste?: Taste,
): ScoreContext {
  const n = pool.length + 1;
  const df = {
    genre: docFreq(pool.map((t) => t.genre)),
    style: docFreq(pool.map((t) => t.style)),
    mood: docFreq(pool.map((t) => t.mood)),
  };
  // Prompt terms count only when they match tags that really exist in the pool.
  const pStyle = merge({}, profile.style);
  for (const term of profile.promptTerms) {
    const t = normalizeTag(term);
    if (df.style[t]) pStyle[t] = (pStyle[t] ?? 0) + 0.3;
  }
  const xs = Object.values(enInfo).map((g) => g.x);
  const ys = Object.values(enInfo).map((g) => g.y);
  const enScale = xs.length > 1 ? Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) || 1 : 1;
  const depths = pool.filter((t) => t.listeners && t.playcount).map((t) => t.playcount! / t.listeners!);
  return {
    profile,
    df,
    n,
    pGenre: applyIdf(profile.genre, df.genre, n),
    pStyle: applyIdf(pStyle, df.style, n),
    pMood: applyIdf(profile.mood, df.mood, n),
    enInfo,
    enScale,
    depthMedian: median(depths),
    taste,
    gateThreshold: weights.gateThreshold,
  };
}

/** Every Noise similarity: soft genre distance on the map, or overlap when coordinates are missing. */
export function enSimilarity(tGenres: string[], pGenres: string[], info: Record<string, EnGenre>, scale: number): number | null {
  if (tGenres.length === 0 || pGenres.length === 0) return null;
  const sigma = weights.enSigma;
  let total = 0;
  for (const g of tGenres) {
    let best = 0;
    for (const h of pGenres) {
      if (g === h) {
        best = 1;
        break;
      }
      const a = info[g];
      const b = info[h];
      if (a && b) {
        const d2 = ((a.x - b.x) / scale) ** 2 + ((a.y - b.y) / scale) ** 2;
        best = Math.max(best, Math.exp(-d2 / (sigma * sigma)));
      }
    }
    total += best;
  }
  return total / tGenres.length;
}

/** How spread out an artist's Every Noise genres are on the map (genre tourism signal), 0..1. */
export function enDispersion(genres: string[], info: Record<string, EnGenre>, scale: number): number | null {
  const pts = genres.map((g) => info[g]).filter(Boolean);
  if (pts.length < 2) return null;
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const avg = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / pts.length;
  return clamp(avg / scale / 0.15);
}

/** Weighted Jaccard over shared credits (arrangers, producers, label in the same era...). */
export function personnelSimilarity(t: TrackFeatures, p: StationProfile): number {
  if (t.credits.length === 0 || Object.keys(p.credits).length === 0) return 0;
  const tk: Record<string, number> = {};
  for (const c of t.credits) {
    if (c.role === "label" && p.yearMean && t.year && Math.abs(t.year - p.yearMean) > 10) continue;
    tk[creditKey(c)] = weights.role[c.role] ?? 0.4;
  }
  let inter = 0;
  let union = 0;
  const keys = new Set([...Object.keys(tk), ...Object.keys(p.credits)]);
  for (const k of keys) {
    const a = tk[k] ?? 0;
    const b = Math.min(1, p.credits[k] ?? 0);
    inter += Math.min(a, b);
    union += Math.max(a, b);
  }
  return union ? inter / union : 0;
}

/**
 * Tacky penalty K(t) in 0..1, averaged over the parts that have data:
 *   D  low replay depth (plays per listener below the pool median)
 *   H  one-hit concentration (share of the artist's plays from their top song)
 *   G  genre tourism (song style far from the artist's identity, or artist scattered on the genre map)
 *   1-Q weak collector demand / rating on Discogs
 */
export function tackyPenalty(t: TrackFeatures, ctx: ScoreContext): { k: number; parts: Record<string, number> } {
  const parts: Record<string, number> = {};
  if (t.listeners && t.playcount && ctx.depthMedian > 0) {
    parts.D = clamp(1 - t.playcount / t.listeners / ctx.depthMedian);
  }
  if (t.artistPlaycount && t.artistTopTrackPlaycount && t.artistPlaycount > 0) {
    parts.H = clamp((t.artistTopTrackPlaycount / t.artistPlaycount - 0.35) / 0.65);
  }
  const disp = enDispersion(t.en, ctx.enInfo, ctx.enScale);
  const songVsArtist = !isEmpty(t.artistStyle) && !isEmpty(t.style) ? 1 - cosine(merge(merge({}, t.genre), t.style), t.artistStyle) : null;
  const g = [disp, songVsArtist].filter((x): x is number => x !== null);
  if (g.length) parts.G = Math.max(...g);
  if (t.discogs && t.discogs.have + t.discogs.want >= 20) {
    const demand = clamp(t.discogs.want / Math.max(1, t.discogs.have));
    const rating = t.discogs.rating && (t.discogs.ratingCount ?? 0) >= 5 ? t.discogs.rating / 5 : undefined;
    const q = rating === undefined ? demand : 0.5 * demand + 0.5 * rating;
    parts.Q = 1 - q;
  }
  const w: Record<string, number> = { D: 0.3, H: 0.3, G: 0.2, Q: 0.2 };
  let sum = 0;
  let wsum = 0;
  for (const [k, v] of Object.entries(parts)) {
    sum += w[k] * v;
    wsum += w[k];
  }
  return { k: wsum ? sum / wsum : 0, parts };
}

function topShared(a: SparseVec, b: SparseVec, n: number): string[] {
  return Object.keys(a)
    .filter((k) => (b[k] ?? 0) > 0 && a[k] > 0)
    .sort((x, y) => a[y] * b[y] - a[x] * b[x])
    .slice(0, n);
}

/**
 * Themes that rarely show up as tags but are obvious from the title or album ("White Christmas",
 * "A Jolly Christmas from Frank Sinatra"). Keys are exclusion stems as parsed from the prompt.
 */
const THEMES: Record<string, string[]> = {
  christma: [
    "christmas", "xmas", "x-mas", "holiday", "santa", "jingle", "sleigh", "noel", "nowell", "yule", "mistletoe",
    "reindeer", "rudolph", "frosty", "snowman", "let it snow", "winter wonderland", "silver bells", "silent night",
    "holy night", "drummer boy", "deck the hall", "joy to the world", "hark the herald", "o come all ye",
    "cold outside", "marshmallow world", "navidad", "nutcracker", "auld lang syne", "chestnuts", "o tannenbaum",
    "carol", "bethlehem", "manger", "nativity", "wise men", "first noel", "god rest ye", "we three kings",
  ],
  live: ["live", "in concert", "live at", "live from"],
  remix: ["remix", "rmx", "edit mix", "club mix"],
};
THEMES.xma = THEMES.christma;
THEMES.holiday = THEMES.christma;

/** True if an exclusion matches the song's title or album, by its own word or a known theme. */
function excludedByText(stem: string, t: TrackFeatures): boolean {
  const text = ` ${`${t.title} ${t.album ?? ""}`.toLowerCase().replace(/[^a-z0-9' -]+/g, " ")} `;
  const words = THEMES[stem] ?? [];
  if (words.some((w) => text.includes(` ${w}`))) return true;
  // The excluded word itself at a word start ("christma" matches "Christmas", "ballad" matches "Ballads").
  return stem.length >= 4 && text.includes(` ${stem}`);
}

export function scoreTrack(t: TrackFeatures, ctx: ScoreContext): ScoreBreakdown {
  const { profile: p, df, n } = ctx;
  const reasons: string[] = [];
  const tg = applyIdf(t.genre, df.genre, n);
  const ts = applyIdf(t.style, df.style, n);
  const tm = applyIdf(t.mood, df.mood, n);

  const cg = cosine(tg, positive(ctx.pGenre));
  const cs = cosine(ts, positive(ctx.pStyle));
  const cm = cosine(tm, positive(ctx.pMood));
  const ce = enSimilarity(t.en, p.en, ctx.enInfo, ctx.enScale);

  // Gate: genre + style (+ Every Noise). Mood never gates.
  const gw = weights.gateLayer;
  const gate = ce === null ? gw.genre * cg + gw.style * cs : (gw.genre * cg + gw.style * cs + gw.en * ce) / (gw.genre + gw.style + gw.en);
  // With no genre or style for the bait (one song, no description, and the tag sources came back empty),
  // there is no lane to gate on: let everything through and let similarity and co-occurrence rank it.
  const noLane = isEmpty(ctx.pGenre) && isEmpty(ctx.pStyle) && ce === null;
  const lanePassed = noLane || gate >= ctx.gateThreshold;
  let passed = lanePassed;
  if (!passed) reasons.push("outside the station's genre lane");

  // Year window: a hard limit only when both years are confirmed original release dates.
  let eraPenalty = 0;
  if (p.yearMean && t.year) {
    const over = Math.abs(t.year - p.yearMean) - p.yearWindow;
    if (over > 0) {
      if (t.yearSure && !p.yearSoft) {
        passed = false;
        reasons.push(`year ${t.year} is outside the station's era`);
      } else eraPenalty = 0.08 * clamp(over / p.yearWindow);
    }
  }
  // Prompt exclusions
  const artistKey = normalizeName(t.artist);
  if (p.excludeArtists.includes(artistKey)) {
    passed = false;
    reasons.push("artist excluded by your prompt");
  }
  const allTags = [...Object.keys(t.genre), ...Object.keys(t.style), ...Object.keys(t.mood)];
  const hit = p.excludeTags.find((x) => allTags.some((tag) => tag === x || tag.startsWith(x)) || excludedByText(x, t));
  if (hit) {
    passed = false;
    reasons.push(`matches "${hit}", which your prompt excluded`);
  }

  // Attribute similarity (layers without data drop out and the rest are renormalized)
  const lw = weights.layer;
  const layers: [number, number][] = [
    [lw.genre, cg],
    [lw.style, cs],
  ];
  if (!isEmpty(t.mood) && !isEmpty(p.mood)) layers.push([lw.mood, cm]);
  if (ce !== null) layers.push([lw.en, ce]);
  const wsum = layers.reduce((s, [w]) => s + w, 0);
  const attr = layers.reduce((s, [w, v]) => s + w * v, 0) / wsum;

  const pers = personnelSimilarity(t, p);
  const co = clamp(t.coSim);

  let taste = 0;
  if (ctx.taste && ctx.taste.count >= 5) {
    const tv = merge(merge({}, t.genre), t.style);
    taste = clamp(cosine(tv, ctx.taste.pos) - cosine(tv, ctx.taste.neg), -1, 1);
  }
  // Artist memory from Trophies and Toss-fars (works from the first answer, no minimum)
  let artistNudge = 0;
  if (ctx.taste?.favorArtists.has(artistKey)) {
    artistNudge += 0.05;
    reasons.push("from an artist you gave a trophy");
  }
  if (ctx.taste?.avoidArtists.has(artistKey)) artistNudge -= 0.15;

  const tacky = tackyPenalty(t, ctx);
  let total = weights.attr * attr + weights.pers * pers + weights.co * co + weights.taste * taste - weights.tacky * tacky.k - eraPenalty + artistNudge;

  // "deep cuts" in the prompt: lean away from heavily played songs.
  if (p.obscurity !== 0 && t.listeners) {
    const pop = clamp(Math.log10(t.listeners + 1) / 7);
    total -= 0.1 * p.obscurity * pop;
  }

  const shared: string[] = [];
  for (const tag of [...topShared(ts, ctx.pStyle, 4), ...topShared(tm, ctx.pMood, 1)]) {
    if (shared.length >= 3) break;
    if (!shared.some((x) => x.includes(tag) || tag.includes(x))) shared.push(tag);
  }
  if (shared.length) reasons.unshift(shared.join(", "));
  if (pers > 0.05) {
    const names = t.credits.filter((c) => c.role !== "label" && p.credits[creditKey(c)]).map((c) => c.name);
    if (names.length) reasons.push(`shares ${names.slice(0, 2).join(" and ")}`);
  }

  // Failed only the genre lane (not the era, a prompt exclusion, or the blocklist).
  const laneOnly = !lanePassed && hardOk(reasons);
  return { total, attr, pers, co, taste, tacky: tacky.k, gate, passed, laneOnly, reasons };
}

export interface Scored {
  t: TrackFeatures;
  s: ScoreBreakdown;
}

/** Score a pool. If the gate leaves too few songs, it relaxes step by step down to the floor. */
export function scorePool(pool: TrackFeatures[], ctx: ScoreContext, minPassing: number): Scored[] {
  let threshold = ctx.gateThreshold;
  let scored: Scored[] = [];
  for (;;) {
    const c = { ...ctx, gateThreshold: threshold };
    scored = pool.map((t) => ({ t, s: scoreTrack(t, c) }));
    const passing = scored.filter((x) => x.s.passed).length;
    if (passing >= minPassing || threshold <= weights.gateFloor) break;
    threshold = Math.max(weights.gateFloor, threshold - 0.02);
  }
  // Nothing passes even at the loosest lane: the bait's genre data doesn't line up with anything found
  // (an obscure artist, thin tags). Rather than "No bites", let lane-only failures through, ranked by
  // similarity and co-occurrence. Only when nothing passes, so a short but on-genre hand is never padded
  // with off-genre songs. Era, exclusions and the blocklist still hold.
  if (!scored.some((x) => x.s.passed)) {
    for (const x of scored) if (x.s.laneOnly) x.s.passed = true;
  }
  return scored.sort((a, b) => b.s.total - a.s.total);
}

function hardOk(reasons: string[]): boolean {
  return !reasons.some((r) => r.startsWith("year ") || r.includes("excluded") || r.includes("blocked"));
}

/**
 * Pick k songs balancing score and variety (maximal marginal relevance):
 * next = argmax  lambda * S(t) - (1 - lambda) * max_{u in picked} cos(t, u),  at most 2 songs per artist.
 */
export function pickDiverse(scored: Scored[], k: number, opts: { requirePreview?: boolean; exclude?: Set<string> } = {}): Scored[] {
  const lambda = weights.mmrLambda;
  const pool = scored.filter((x) => x.s.passed && !opts.exclude?.has(x.t.key) && (!opts.requirePreview || x.t.deezerId));
  const picked: Scored[] = [];
  const perArtist: Record<string, number> = {};
  const vec = (t: TrackFeatures) => merge(merge({}, t.genre), t.style);
  while (picked.length < k && pool.length) {
    let bestI = -1;
    let best = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const a = normalizeName(pool[i].t.artist);
      if ((perArtist[a] ?? 0) >= weights.maxPerArtist) continue;
      const sim = picked.length ? Math.max(...picked.map((p) => cosine(vec(pool[i].t), vec(p.t)))) : 0;
      const v = lambda * pool[i].s.total - (1 - lambda) * sim;
      if (v > best) {
        best = v;
        bestI = i;
      }
    }
    if (bestI < 0) break;
    const [chosen] = pool.splice(bestI, 1);
    const a = normalizeName(chosen.t.artist);
    perArtist[a] = (perArtist[a] ?? 0) + 1;
    picked.push(chosen);
  }
  return picked;
}
