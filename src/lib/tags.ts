/** Tag cleanup and sorting into genre / style / mood layers. */

const SYNONYMS: Record<string, string> = {
  "hiphop": "hip hop",
  "hip hop rap": "hip hop",
  "rap": "hip hop",
  "r and b": "rnb",
  "r n b": "rnb",
  "rhythm and blues": "rnb",
  "rock n roll": "rock and roll",
  "rock 'n' roll": "rock and roll",
  "rocknroll": "rock and roll",
  "electronica": "electronic",
  "electro": "electronic",
  "funk soul": "soul",
  "funk / soul": "soul",
  "easy listening": "easy listening",
  "traditional vocal pop": "traditional pop",
  "vocal pop": "traditional pop",
  "crooners": "crooner",
  "singer songwriter": "singer-songwriter",
  "singersongwriter": "singer-songwriter",
  "alt country": "alt-country",
  "alternative country": "alt-country",
  "indie": "indie rock",
  "classic soul": "soul",
  "motown sound": "motown",
  "lofi": "lo-fi",
  "lo fi": "lo-fi",
  "drum n bass": "drum and bass",
  "dnb": "drum and bass",
  "edm": "electronic",
};

/** Broad genres. Anything else that is not a mood is treated as a fine-grained style. */
const BROAD = new Set([
  "rock", "pop", "jazz", "soul", "hip hop", "electronic", "country", "folk", "blues", "classical",
  "rnb", "metal", "punk", "reggae", "latin", "funk", "world", "gospel", "dance", "ambient",
  "experimental", "alternative", "indie rock", "soundtrack", "new age", "children's", "stage and screen",
  "brass and military", "non-music",
]);

const MOODS = new Set([
  "chill", "chillout", "mellow", "smooth", "romantic", "sad", "melancholic", "melancholy", "happy",
  "upbeat", "energetic", "dark", "atmospheric", "dreamy", "sexy", "sensual", "nostalgic", "relaxing",
  "relax", "calm", "aggressive", "epic", "uplifting", "late night", "night", "nocturnal", "summer",
  "winter", "rainy day", "party", "love", "love songs", "sentimental", "haunting", "ethereal", "groovy",
  "laid back", "laid-back", "moody", "introspective", "beautiful", "catchy", "fun", "feel good",
  "feelgood", "bittersweet", "lush", "warm", "cozy", "intimate", "brooding", "hypnotic", "driving",
  "road trip", "sunny", "soothing", "peaceful", "lonely", "heartbreak", "angry", "playful", "classy",
  "sophisticated", "swagger", "cinematic", "psychedelic mood", "spacey", "trippy", "gritty", "raw",
  "soulful", "jazzy", "bluesy", "anthemic", "triumphant", "tender", "wistful", "somber", "dramatic",
]);

/** Tags that say nothing about the music. */
const JUNK = new Set([
  "seen live", "favorites", "favourites", "favorite", "favourite", "my favorite", "my favourites",
  "awesome", "love it", "loved", "amazing", "best", "good", "great", "cool", "spotify", "beautiful voice",
  "albums i own", "under 2000 listeners", "check out", "all", "music", "male vocalists", "female vocalists",
  "male vocalist", "female vocalist", "singer", "american", "british", "usa", "uk", "english", "seen",
  "to listen", "favorite songs", "favourite songs", "male", "female",
]);

const DECADE = /^(?:19|20)?(\d0)'?s$/;

export function normalizeTag(raw: string): string {
  let t = raw.toLowerCase().trim();
  t = t.replace(/&/g, " and ").replace(/[_]/g, " ").replace(/\s*-\s*/g, " ").replace(/\s+/g, " ").trim();
  // "funk / soul" style Discogs genres
  t = t.replace(/\s*\/\s*/g, " / ");
  if (SYNONYMS[t]) t = SYNONYMS[t];
  return t;
}

export function normalizeName(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/\(.*?\)|\[.*?\]/g, " ") // drop "(Remastered 2003)" etc.
    .replace(/\s-\s.*$/, " ") // drop " - Remastered" suffixes
    .replace(/\bfeat\.?\b.*$|\bft\.?\b.*$/, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/^the /, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function songKey(artist: string, title: string): string {
  return `${normalizeName(artist)}|${normalizeName(title)}`;
}

export type LayerName = "genre" | "style" | "mood";

/** Decide which layer a tag belongs to. Returns null for junk, decades and artist names. */
export function classifyTag(raw: string, artistName?: string): { tag: string; layer: LayerName } | null {
  const tag = normalizeTag(raw);
  if (!tag || tag.length < 2 || JUNK.has(tag)) return null;
  if (DECADE.test(tag.replace(/\s/g, ""))) return null;
  if (artistName && normalizeName(tag) === normalizeName(artistName)) return null;
  if (MOODS.has(tag)) return { tag, layer: "mood" };
  if (BROAD.has(tag)) return { tag, layer: "genre" };
  return { tag, layer: "style" };
}

export function isMoodWord(word: string): boolean {
  return MOODS.has(normalizeTag(word));
}

/** Pull a decade like "50s" or "1960s" out of a tag; returns the start year or null. */
export function decadeOf(raw: string): number | null {
  const m = raw.toLowerCase().replace(/\s/g, "").match(/^(19|20)?(\d)0'?s$/);
  if (!m) return null;
  const century = m[1] ?? (Number(m[2]) >= 3 ? "19" : "20");
  return Number(`${century}${m[2]}0`);
}
