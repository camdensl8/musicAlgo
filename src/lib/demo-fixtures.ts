/**
 * A small fake music world for tests and for DEMO_MODE=1 (try the app with no API keys).
 * Centered on the Tony Bennett station: crooners should come back, Marvin Gaye
 * (a co-listening neighbor in a different genre) should be gated out, and a
 * one-hit novelty act should be penalized.
 */
import type { DeezerTrack, Sources, TagCount } from "@/lib/sources";
import { normalizeName, songKey } from "@/lib/tags";
import type { Credit } from "@/lib/types";

interface ArtistFx {
  tags: [string, number][];
  listeners: number;
  playcount: number;
  similar: [string, number][];
  top: [string, number][]; // title, playcount
}
interface TrackFx {
  artist: string;
  title: string;
  year: number;
  tags: string[];
  listeners: number;
  playcount: number;
  discogs?: { genres: string[]; styles: string[]; label: string; have: number; want: number; credits: Credit[] };
  mbGenres?: string[];
}

const crooner: [string, number][] = [["crooner", 100], ["easy listening", 80], ["traditional pop", 60], ["jazz", 40]];

export const artists: Record<string, ArtistFx> = {
  "Tony Bennett": {
    tags: [["jazz", 100], ["vocal jazz", 80], ["crooner", 60], ["easy listening", 50], ["traditional pop", 45], ["swing", 30], ["male vocalists", 40], ["smooth", 20]],
    listeners: 2_000_000, playcount: 40_000_000,
    similar: [["Frank Sinatra", 0.9], ["Dean Martin", 0.85], ["Marvin Gaye", 0.5], ["Al Martino", 0.5]],
    top: [["I Left My Heart in San Francisco", 3_000_000], ["The Way You Look Tonight", 1_000_000]],
  },
  "Frank Sinatra": {
    tags: [["jazz", 100], ["crooner", 90], ["swing", 70], ["vocal jazz", 60], ["easy listening", 50], ["traditional pop", 40], ["oldies", 30], ["romantic", 15]],
    listeners: 4_000_000, playcount: 120_000_000,
    similar: [["Dean Martin", 0.95], ["Tony Bennett", 0.9]],
    top: [["Fly Me to the Moon", 9_000_000], ["Summer Wind", 3_000_000], ["The Way You Look Tonight", 2_500_000], ["Come Fly With Me", 2_200_000], ["Witchcraft", 1_800_000], ["I've Got You Under My Skin", 2_000_000]],
  },
  "Dean Martin": {
    tags: [["crooner", 100], ["easy listening", 70], ["oldies", 50], ["jazz", 40], ["swing", 40], ["traditional pop", 30]],
    listeners: 3_000_000, playcount: 60_000_000,
    similar: [["Frank Sinatra", 0.95], ["Al Martino", 0.6]],
    top: [["That's Amore", 6_000_000], ["Ain't That a Kick in the Head", 3_000_000], ["Sway", 2_800_000], ["Volare", 2_000_000], ["Return to Me", 1_500_000], ["Memories Are Made of This", 1_400_000]],
  },
  "Marvin Gaye": {
    tags: [["soul", 100], ["motown", 80], ["rnb", 70], ["funk", 40], ["oldies", 40], ["smooth", 25], ["sexy", 20]],
    listeners: 3_500_000, playcount: 90_000_000,
    similar: [["Tony Bennett", 0.3]],
    top: [["Sexual Healing", 8_000_000], ["Let's Get It On", 7_000_000], ["What's Going On", 6_000_000], ["Mercy Mercy Me", 3_000_000], ["Inner City Blues", 2_500_000], ["Trouble Man", 2_000_000]],
  },
  "Al Martino": {
    tags: [["crooner", 100], ["easy listening", 80], ["traditional pop", 50], ["italian", 30]],
    listeners: 400_000, playcount: 6_000_000,
    similar: [["Dean Martin", 0.7]],
    top: [["Spanish Eyes", 1_500_000], ["Speak Softly Love", 900_000], ["Here in My Heart", 700_000], ["Volare", 400_000], ["Mary in the Morning", 350_000], ["Painted Tainted Rose", 300_000]],
  },
  "Vic Damone": {
    tags: crooner, listeners: 300_000, playcount: 4_000_000, similar: [], top: [["On the Street Where You Live", 1_000_000]],
  },
  "Nat King Cole": {
    tags: [["jazz", 100], ["vocal jazz", 90], ["crooner", 60], ["swing", 40], ["easy listening", 40]],
    listeners: 3_000_000, playcount: 70_000_000, similar: [], top: [["Unforgettable", 6_000_000]],
  },
  "Novelty Nick": {
    // One-hit act: 95% of plays come from one song, people rarely replay it.
    tags: crooner, listeners: 900_000, playcount: 2_000_000, similar: [], top: [["Crooner Novelty Hit", 1_900_000]],
  },
};

export const tracks: TrackFx[] = [
  { artist: "Tony Bennett", title: "The Way You Look Tonight", year: 1962, tags: ["jazz", "vocal jazz", "crooner", "smooth"], listeners: 400_000, playcount: 2_400_000,
    discogs: { genres: ["Jazz", "Pop"], styles: ["Vocal", "Easy Listening", "Swing"], label: "Columbia", have: 2000, want: 400, credits: [{ name: "Ralph Burns", role: "arranger" }] }, mbGenres: ["vocal jazz", "traditional pop"] },
  { artist: "Frank Sinatra", title: "Fly Me to the Moon", year: 1964, tags: ["jazz", "swing", "crooner", "romantic"], listeners: 2_000_000, playcount: 12_000_000,
    discogs: { genres: ["Jazz", "Pop"], styles: ["Vocal", "Big Band", "Swing"], label: "Reprise", have: 5000, want: 1500, credits: [{ name: "Quincy Jones", role: "arranger" }] }, mbGenres: ["vocal jazz", "traditional pop"] },
  { artist: "Frank Sinatra", title: "Summer Wind", year: 1966, tags: ["crooner", "easy listening", "jazz"], listeners: 900_000, playcount: 5_000_000,
    discogs: { genres: ["Jazz", "Pop"], styles: ["Vocal", "Easy Listening"], label: "Reprise", have: 3000, want: 900, credits: [{ name: "Ralph Burns", role: "arranger" }] } },
  { artist: "Frank Sinatra", title: "Come Fly With Me", year: 1958, tags: ["swing", "crooner", "big band"], listeners: 800_000, playcount: 4_500_000,
    discogs: { genres: ["Jazz"], styles: ["Vocal", "Big Band"], label: "Capitol", have: 4000, want: 1200, credits: [{ name: "Billy May", role: "arranger" }] } },
  { artist: "Frank Sinatra", title: "Witchcraft", year: 1957, tags: ["swing", "crooner"], listeners: 600_000, playcount: 3_500_000 },
  { artist: "Frank Sinatra", title: "I've Got You Under My Skin", year: 1956, tags: ["swing", "crooner", "big band"], listeners: 700_000, playcount: 4_000_000 },
  { artist: "Dean Martin", title: "Ain't That a Kick in the Head", year: 1960, tags: ["crooner", "swing", "easy listening"], listeners: 900_000, playcount: 5_000_000,
    discogs: { genres: ["Pop"], styles: ["Vocal", "Easy Listening"], label: "Capitol", have: 1500, want: 300, credits: [{ name: "Nelson Riddle", role: "arranger" }] } },
  { artist: "Dean Martin", title: "Sway", year: 1954, tags: ["crooner", "easy listening", "mambo"], listeners: 800_000, playcount: 4_200_000 },
  { artist: "Dean Martin", title: "Volare", year: 1958, tags: ["crooner", "easy listening", "italian"], listeners: 500_000, playcount: 2_500_000 },
  { artist: "Dean Martin", title: "Return to Me", year: 1958, tags: ["crooner", "easy listening"], listeners: 400_000, playcount: 2_000_000 },
  { artist: "Dean Martin", title: "Memories Are Made of This", year: 1955, tags: ["crooner", "oldies"], listeners: 350_000, playcount: 1_800_000 },
  { artist: "Marvin Gaye", title: "What's Going On", year: 1971, tags: ["soul", "motown", "rnb", "smooth"], listeners: 2_000_000, playcount: 14_000_000,
    discogs: { genres: ["Funk / Soul"], styles: ["Soul", "Rhythm & Blues"], label: "Tamla", have: 9000, want: 4000, credits: [{ name: "Marvin Gaye", role: "producer" }] }, mbGenres: ["soul", "rnb"] },
  { artist: "Marvin Gaye", title: "Let's Get It On", year: 1973, tags: ["soul", "funk", "sexy"], listeners: 2_000_000, playcount: 12_000_000 },
  { artist: "Marvin Gaye", title: "Mercy Mercy Me", year: 1971, tags: ["soul", "motown"], listeners: 1_000_000, playcount: 6_000_000 },
  { artist: "Marvin Gaye", title: "Inner City Blues", year: 1971, tags: ["soul", "funk"], listeners: 900_000, playcount: 5_000_000 },
  { artist: "Marvin Gaye", title: "Trouble Man", year: 1972, tags: ["soul", "funk"], listeners: 700_000, playcount: 4_000_000 },
  { artist: "Al Martino", title: "Speak Softly Love", year: 1972, tags: ["crooner", "easy listening"], listeners: 200_000, playcount: 1_000_000 },
  { artist: "Al Martino", title: "Here in My Heart", year: 1952, tags: ["crooner", "traditional pop"], listeners: 150_000, playcount: 800_000 },
  { artist: "Al Martino", title: "Volare", year: 1960, tags: ["crooner", "italian"], listeners: 100_000, playcount: 500_000 },
  { artist: "Al Martino", title: "Mary in the Morning", year: 1967, tags: ["crooner", "easy listening"], listeners: 90_000, playcount: 450_000 },
  { artist: "Vic Damone", title: "On the Street Where You Live", year: 1956, tags: ["crooner", "easy listening", "traditional pop"], listeners: 200_000, playcount: 1_200_000 },
  { artist: "Nat King Cole", title: "Unforgettable", year: 1951, tags: ["vocal jazz", "crooner", "jazz", "romantic"], listeners: 1_500_000, playcount: 9_000_000,
    discogs: { genres: ["Jazz", "Pop"], styles: ["Vocal", "Easy Listening"], label: "Capitol", have: 2500, want: 800, credits: [{ name: "Nelson Riddle", role: "arranger" }] } },
  { artist: "Novelty Nick", title: "Crooner Novelty Hit", year: 1961, tags: ["crooner", "easy listening", "traditional pop"], listeners: 1_200_000, playcount: 1_500_000 },
];

const trackByKey = new Map(tracks.map((t) => [songKey(t.artist, t.title), t]));
const artistByKey = new Map(Object.entries(artists).map(([name, a]) => [normalizeName(name), { name, ...a }]));
const idOf = (key: string) => Math.abs([...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));

/** Last.fm similar tracks for the seed: crooners plus Marvin Gaye (oldies listeners play both). */
const similarToSeed: [string, string, number][] = [
  ["Frank Sinatra", "Fly Me to the Moon", 0.9],
  ["Nat King Cole", "Unforgettable", 0.7],
  ["Dean Martin", "Ain't That a Kick in the Head", 0.8],
  ["Marvin Gaye", "What's Going On", 0.6],
  ["Vic Damone", "On the Street Where You Live", 0.5],
  ["Novelty Nick", "Crooner Novelty Hit", 0.55],
];

function deezer(t: TrackFx): DeezerTrack {
  const key = songKey(t.artist, t.title);
  return { key, deezerId: idOf(key), title: t.title, artist: t.artist, artistDeezerId: idOf(t.artist), album: `${t.title} (album)`, preview: `https://preview.example/${idOf(key)}.mp3`, cover: null };
}

export function fakeSources(): Sources {
  const byDeezer = new Map(tracks.map((t) => [idOf(songKey(t.artist, t.title)), t]));
  const tagList = (names: string[]): TagCount[] => names.map((name, i) => ({ name, count: 100 - i * 15 }));
  return {
    async searchTracks(q) {
      const words = q.toLowerCase().split(/\s+/);
      return tracks.filter((t) => words.every((w) => `${t.artist} ${t.title}`.toLowerCase().includes(w))).map(deezer);
    },
    async findTrack(artist, title) {
      const t = trackByKey.get(songKey(artist, title));
      return t ? deezer(t) : null;
    },
    async trackDetail(id) {
      const t = byDeezer.get(id);
      return t ? { isrc: `ISRC${id}`, year: t.year + 40 } : null; // Deezer often reports the reissue year
    },
    async deezerRelatedArtists() {
      return [];
    },
    async deezerArtistTop() {
      return [];
    },
    async deezerArtistRadio() {
      return [];
    },
    async similarTracks(artist, title) {
      if (songKey(artist, title) === songKey("Tony Bennett", "The Way You Look Tonight"))
        return similarToSeed.map(([a, t, match]) => ({ artist: a, title: t, match }));
      return [];
    },
    async similarArtists(artist) {
      return (artistByKey.get(normalizeName(artist))?.similar ?? []).map(([name, match]) => ({ name, match }));
    },
    async artistTopTracks(artist, limit) {
      return (artistByKey.get(normalizeName(artist))?.top ?? []).slice(0, limit).map(([title, playcount]) => ({ title, playcount, listeners: playcount / 5 }));
    },
    async tagTopTracks() {
      return [];
    },
    async artistTags(artist) {
      return (artistByKey.get(normalizeName(artist))?.tags ?? []).map(([name, count]) => ({ name, count }));
    },
    async artistStats(artist) {
      const a = artistByKey.get(normalizeName(artist));
      return a ? { listeners: a.listeners, playcount: a.playcount } : null;
    },
    async trackInfo(artist, title) {
      const t = trackByKey.get(songKey(artist, title));
      return t ? { listeners: t.listeners, playcount: t.playcount, tags: tagList(t.tags) } : null;
    },
    async mbByIsrc(isrc) {
      const t = byDeezer.get(Number(isrc.replace("ISRC", "")));
      return t ? { genres: tagList(t.mbGenres ?? []), firstYear: t.year } : null;
    },
    async mbArtist() {
      return null;
    },
    async discogsSearch(artist, title) {
      const t = trackByKey.get(songKey(artist, title));
      if (!t?.discogs) return null;
      return { releaseId: idOf(t.title), genres: t.discogs.genres, styles: t.discogs.styles, year: t.year + 30, label: t.discogs.label, have: t.discogs.have, want: t.discogs.want };
    },
    async discogsRelease(_id, title) {
      const t = tracks.find((x) => x.title === title && x.discogs);
      if (!t?.discogs) return null;
      return { credits: t.discogs.credits, label: t.discogs.label, have: t.discogs.have, want: t.discogs.want, rating: 4.4, ratingCount: 30 };
    },
  };
}

export const seed = deezer(tracks[0]);
