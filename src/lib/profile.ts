import { weights } from "./config";
import type { ParsedPrompt } from "./prompt";
import type { StationProfile, TrackFeatures } from "./types";
import { addTo, mean, merge } from "./vectors";

export function creditKey(c: { role: string; name: string }): string {
  return `${c.role}|${c.name.toLowerCase()}`;
}

/** Station profile = average of the seed songs, nudged by the prompt. */
export function buildProfile(seeds: TrackFeatures[], prompt: ParsedPrompt): StationProfile {
  const genre = mean(seeds.map((s) => s.genre));
  const style = mean(seeds.map((s) => s.style));
  const mood = mean(seeds.map((s) => s.mood));
  for (const m of prompt.moods) addTo(mood, m, 0.5);

  const credits: Record<string, number> = {};
  for (const s of seeds) for (const c of s.credits) addTo(credits, creditKey(c), weights.role[c.role] ?? 0.4);

  const en = [...new Set(seeds.flatMap((s) => s.en))];

  let yearMean: number | undefined;
  let yearWindow = 12;
  let yearSoft = false;
  if (prompt.decades.length) {
    const lo = Math.min(...prompt.decades);
    const hi = Math.max(...prompt.decades) + 9;
    yearMean = (lo + hi) / 2;
    yearWindow = (hi - lo) / 2 + 2;
  } else {
    const sure = seeds.filter((s) => s.year && s.yearSure).map((s) => s.year!);
    const any = seeds.map((s) => s.year).filter((y): y is number => !!y);
    const years = sure.length ? sure : any;
    yearSoft = sure.length === 0;
    if (years.length) {
      yearMean = years.reduce((a, b) => a + b, 0) / years.length;
      const spread = Math.max(...years) - Math.min(...years);
      yearWindow = Math.max(12, spread / 2 + 8);
    }
  }

  return {
    genre,
    style,
    mood,
    en,
    credits,
    yearMean,
    yearWindow,
    yearSoft,
    excludeTags: prompt.excludeTags,
    excludeArtists: prompt.excludeArtists,
    promptTerms: prompt.terms,
    obscurity: prompt.obscurity,
  };
}

/**
 * Rocchio update after the keep/toss round:
 * p' = p + a * mean(kept) - b * mean(tossed). Every Noise genres of kept songs join the station.
 */
export function applyFeedback(p: StationProfile, kept: TrackFeatures[], tossed: TrackFeatures[]): StationProfile {
  const out: StationProfile = structuredClone(p);
  const a = weights.rocchioYes;
  const b = weights.rocchioNo;
  if (kept.length) {
    merge(out.genre, mean(kept.map((t) => t.genre)), a);
    merge(out.style, mean(kept.map((t) => t.style)), a);
    merge(out.mood, mean(kept.map((t) => t.mood)), a);
    out.en = [...new Set([...out.en, ...kept.flatMap((t) => t.en)])];
    for (const t of kept) for (const c of t.credits) addTo(out.credits, creditKey(c), 0.5 * (weights.role[c.role] ?? 0.4));
  }
  if (tossed.length) {
    merge(out.genre, mean(tossed.map((t) => t.genre)), -b);
    merge(out.style, mean(tossed.map((t) => t.style)), -b);
    merge(out.mood, mean(tossed.map((t) => t.mood)), -b);
  }
  return out;
}
