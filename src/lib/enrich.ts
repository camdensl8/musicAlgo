/** Turn an (artist, title) into full TrackFeatures using every source. */
import { weights } from "./config";
import type { Sources, TagCount } from "./sources";
import type { Store } from "./store";
import { classifyTag, normalizeName, songKey } from "./tags";
import type { Credit, SparseVec, TrackFeatures, TrackRef } from "./types";
import { addTo, merge, unit } from "./vectors";

interface Layers {
  genre: SparseVec;
  style: SparseVec;
  mood: SparseVec;
}
const emptyLayers = (): Layers => ({ genre: {}, style: {}, mood: {} });

/** Split one source's tag list into layers, unit-normalize each, then scale by trust * level. */
export function tagsToLayers(tags: TagCount[], scale: number, artistName?: string): Layers {
  const l = emptyLayers();
  const max = Math.max(1, ...tags.map((t) => t.count));
  for (const t of tags) {
    const c = classifyTag(t.name, artistName);
    if (c) addTo(l[c.layer], c.tag, t.count / max);
  }
  return { genre: merge({}, unit(l.genre), scale), style: merge({}, unit(l.style), scale), mood: merge({}, unit(l.mood), scale) };
}

function addLayers(into: Layers, from: Layers): void {
  merge(into.genre, from.genre);
  merge(into.style, from.style);
  merge(into.mood, from.mood);
}

export interface EnrichOptions {
  credits: boolean; // fetch Discogs release credits (slower; done for top candidates and seeds)
  enLoaded: boolean;
}

/**
 * Builds features for one song. Returns null only when the song cannot be identified at all.
 * Calls to different services run in parallel; each service has its own rate limit.
 */
export async function enrichTrack(
  src: Sources,
  store: Store,
  stub: { artist: string; title: string; coSim: number; via: string[] },
  known: Partial<TrackRef> | undefined,
  opts: EnrichOptions,
): Promise<TrackFeatures | null> {
  const { artist, title } = stub;

  // Deezer: catalog id, preview, ISRC. Last.fm and Discogs calls start at the same time.
  const dzP = known?.deezerId ? Promise.resolve(known as TrackRef & { deezerId: number }) : src.findTrack(artist, title).catch(() => null);
  const trackInfoP = src.trackInfo(artist, title).catch(() => null);
  const artistTagsP = src.artistTags(artist).catch(() => [] as TagCount[]);
  const artistStatsP = src.artistStats(artist).catch(() => null);
  const topP = src.artistTopTracks(artist, 1).catch(() => []);
  const dgP = src.discogsSearch(artist, title).catch(() => null);

  const dz = await dzP;
  const detail = dz?.deezerId ? await src.trackDetail(dz.deezerId).catch(() => null) : null;
  const isrc = detail?.isrc;
  const mbP = isrc ? src.mbByIsrc(isrc).catch(() => null) : Promise.resolve(null);

  const [trackInfo, artistTags, artistStats, top, dg, mb] = await Promise.all([trackInfoP, artistTagsP, artistStatsP, topP, dgP, mbP]);
  if (!dz && !trackInfo && !dg && !mb) return null;

  const rel = opts.credits && dg ? await src.discogsRelease(dg.releaseId, title).catch(() => null) : null;

  const w = weights;
  const track = emptyLayers();
  const artistLevel = emptyLayers();

  // Song level
  if (trackInfo) addLayers(track, tagsToLayers(trackInfo.tags, w.source.lastfm * w.level.track, artist));
  if (mb) addLayers(track, tagsToLayers(mb.genres, w.source.musicbrainz * w.level.track, artist));
  // Album level (Discogs release genres + styles)
  if (dg) {
    const g = emptyLayers();
    for (const x of dg.genres) {
      const c = classifyTag(x);
      if (c) addTo(c.layer === "style" ? g.genre : g[c.layer], c.tag, 1); // Discogs "genres" are always broad
    }
    for (const x of dg.styles) {
      const c = classifyTag(x);
      if (c) addTo(c.layer === "genre" ? g.genre : g[c.layer], c.tag, 1);
    }
    const scale = w.source.discogs * w.level.album;
    addLayers(track, { genre: merge({}, unit(g.genre), scale), style: merge({}, unit(g.style), scale), mood: merge({}, unit(g.mood), scale) });
  }
  // Artist level: Last.fm artist tags, or MusicBrainz artist genres when Last.fm is not available
  if (artistTags.length) addLayers(artistLevel, tagsToLayers(artistTags, w.source.lastfm * w.level.artist, artist));
  else if (mb?.artistId) {
    const mba = await src.mbArtist(mb.artistId).catch(() => null);
    if (mba?.genres.length) addLayers(artistLevel, tagsToLayers(mba.genres, w.source.musicbrainz * w.level.artist, artist));
  }
  addLayers(track, artistLevel);

  // Original release year: MusicBrainz first release beats reissue dates from Deezer/Discogs.
  const years = [dg?.year, detail?.year].filter((y): y is number => !!y);
  const year = mb?.firstYear ?? (years.length ? Math.min(...years) : undefined);

  const credits: Credit[] = [...(rel?.credits ?? [])];
  const label = rel?.label ?? dg?.label;
  if (label) credits.push({ name: label, role: "label" });

  // Every Noise microgenres (artist level), or voted in from similar artists when missing.
  const artistKey = normalizeName(artist);
  let en: string[] = [];
  let enInferred = false;
  if (opts.enLoaded) {
    en = (await store.enGenresForArtists([artistKey]))[artistKey] ?? [];
    if (en.length === 0) {
      en = await inferEn(src, store, artist);
      enInferred = en.length > 0;
    }
  }

  return {
    key: songKey(artist, title),
    artist: dz?.artist || artist,
    title: dz?.title || title,
    deezerId: dz?.deezerId,
    artistDeezerId: dz?.artistDeezerId,
    album: dz?.album,
    preview: dz?.preview ?? null,
    cover: dz?.cover ?? null,
    year,
    yearSure: !!mb?.firstYear,
    isrc,
    genre: track.genre,
    style: track.style,
    mood: track.mood,
    artistStyle: merge(merge({}, artistLevel.genre), artistLevel.style),
    en,
    enInferred,
    credits,
    label,
    listeners: trackInfo?.listeners,
    playcount: trackInfo?.playcount,
    artistListeners: artistStats?.listeners,
    artistPlaycount: artistStats?.playcount,
    artistTopTrackPlaycount: top[0]?.playcount,
    discogs: rel || dg ? { have: rel?.have ?? dg?.have ?? 0, want: rel?.want ?? dg?.want ?? 0, rating: rel?.rating, ratingCount: rel?.ratingCount, releaseId: dg?.releaseId } : undefined,
    coSim: stub.coSim,
    via: stub.via,
  };
}

/** Vote Every Noise genres for an artist that is not on the map, using Last.fm similar artists that are. */
export async function inferEn(src: Sources, store: Store, artist: string): Promise<string[]> {
  const similar = await src.similarArtists(artist, 15).catch(() => []);
  if (similar.length === 0) return [];
  const keys = similar.map((s) => normalizeName(s.name));
  const map = await store.enGenresForArtists(keys);
  const votes: Record<string, number> = {};
  let total = 0;
  similar.forEach((s, i) => {
    const gs = map[keys[i]];
    if (!gs) return;
    total += s.match;
    for (const g of gs) votes[g] = (votes[g] ?? 0) + s.match;
  });
  if (total === 0) return [];
  return Object.entries(votes)
    .filter(([, v]) => v / total >= 0.25)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([g]) => g);
}
