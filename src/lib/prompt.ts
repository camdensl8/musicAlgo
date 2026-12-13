/**
 * V1 prompt understanding without an LLM: decades, exclusions, mood words,
 * obscurity hints, and leftover genre/style words. Seeds do most of the work;
 * the prompt nudges.
 */
import { decadeOf, isMoodWord, normalizeName, normalizeTag } from "./tags";

export interface ParsedPrompt {
  decades: number[]; // decade start years, e.g. [1950, 1960]
  moods: string[];
  terms: string[]; // possible genre/style tags
  excludeTags: string[];
  excludeArtists: string[];
  obscurity: number; // 1 = deep cuts, -1 = hits OK, 0 = neutral
}

const STOP = new Set([
  "a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "with", "like", "some", "music", "songs",
  "song", "stuff", "me", "my", "i", "want", "give", "play", "something", "that", "this", "is", "are", "be",
  "more", "less", "vibe", "vibes", "feel", "feeling", "kind", "type", "station", "playlist", "but", "just",
  "really", "very", "please", "new", "good", "great", "listen", "listening", "while", "at", "from", "by",
]);

const OBSCURE = /\b(deep cuts?|obscure|underground|hidden gems?|lesser[- ]known|b[- ]sides?|underrated|rare)\b/;
const HITS = /\b(hits|popular|classics|well[- ]known|mainstream|bangers)\b/;

/** Words that read like genres when matched against real tags. */
export function parsePrompt(raw: string, knownTag?: (t: string) => boolean): ParsedPrompt {
  const text = ` ${raw.toLowerCase()} `;
  const out: ParsedPrompt = { decades: [], moods: [], terms: [], excludeTags: [], excludeArtists: [], obscurity: 0 };

  // Exclusions: "no ballads", "without Sinatra", "not too slow"
  let rest = text.replace(
    /\b(?:no|not|without|except|minus|avoid|skip|nothing)\s+(?:any\s+|too\s+)?([a-z0-9'&.\- ]+?)(?=[,.;!?]|\band\b|\bbut\b|\bor\b|$)/g,
    (_m, phrase: string) => {
      const p = phrase.trim();
      if (!p) return " ";
      const tag = normalizeTag(p.replace(/s$/, ""));
      if (isMoodWord(p) || isMoodWord(tag) || (knownTag && (knownTag(p) || knownTag(tag)))) out.excludeTags.push(tag);
      else if (p.split(" ").length <= 4) {
        // Unknown phrase: treat as both a tag stem and a possible artist name.
        out.excludeTags.push(tag);
        out.excludeArtists.push(normalizeName(p));
      }
      return " ";
    },
  );

  // Decades: "50s", "1960s", "60's"
  rest = rest.replace(/\b((?:19|20)?\d0)'?s\b/g, (m) => {
    const d = decadeOf(m);
    if (d) out.decades.push(d);
    return " ";
  });

  if (OBSCURE.test(rest)) out.obscurity = 1;
  else if (HITS.test(rest)) out.obscurity = -1;
  rest = rest.replace(OBSCURE, " ").replace(HITS, " ");

  const words = rest.replace(/[^a-z0-9'&\- ]+/g, " ").split(/\s+/).filter(Boolean);
  const used = new Set<number>();
  // Moods and multi-word terms first (trigrams, bigrams), then single words.
  for (const n of [3, 2, 1]) {
    for (let i = 0; i + n <= words.length; i++) {
      if ([...Array(n).keys()].some((k) => used.has(i + k))) continue;
      const gram = words.slice(i, i + n).join(" ");
      if (n === 1 && STOP.has(gram)) continue;
      if (isMoodWord(gram)) {
        out.moods.push(normalizeTag(gram));
        for (let k = 0; k < n; k++) used.add(i + k);
      } else if (n > 1 ? knownTag?.(gram) : !STOP.has(gram) && gram.length > 2) {
        out.terms.push(normalizeTag(gram));
        for (let k = 0; k < n; k++) used.add(i + k);
      }
    }
  }
  // Also keep two-word phrases ("vocal jazz", "yacht rock"); scoring only uses terms that match real tags.
  for (let i = 0; i + 2 <= words.length; i++) {
    if (STOP.has(words[i]) || STOP.has(words[i + 1]) || used.has(i) && isMoodWord(words[i])) continue;
    out.terms.push(normalizeTag(`${words[i]} ${words[i + 1]}`));
  }
  out.decades = [...new Set(out.decades)].sort();
  out.moods = [...new Set(out.moods)];
  out.terms = [...new Set(out.terms)];
  return out;
}
