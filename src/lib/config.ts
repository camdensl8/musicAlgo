/** Accept the Supabase URL with or without extra paths like /rest/v1/ (keep only https://<project>.supabase.co). */
export function supabaseOrigin(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return raw.trim();
  }
}

function num(name: string, fallback: number): number {
  const v = process.env[name];
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  lastfmKey: process.env.LASTFM_API_KEY ?? "",
  discogsToken: process.env.DISCOGS_TOKEN ?? "",
  contactEmail: process.env.CONTACT_EMAIL ?? "",
  supabaseUrl: supabaseOrigin(process.env.SUPABASE_URL),
  supabaseKey: (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim(),
  passcode: process.env.APP_PASSCODE ?? "",
  workBudgetMs: num("WORK_BUDGET_MS", 8000),
  roundSize: num("ROUND_SIZE", 8),
  playlistSize: num("PLAYLIST_SIZE", 30),
  enrichLimit: num("ENRICH_LIMIT", 60),
};

export function userAgent(): string {
  const contact = config.contactEmail || "unknown";
  return `musicAlgo/0.1 ( ${contact} )`;
}

/** Scoring weights. Kept in one place so tuning is easy. */
export const weights = {
  // S(t) = attr*simAttr + pers*simPers + co*simCo + taste*F - tacky*K
  attr: 0.35,
  pers: 0.15,
  co: 0.2,
  taste: 0.2,
  tacky: 0.1,
  // Attribute similarity layers (renormalized when a layer has no data)
  layer: { genre: 0.15, style: 0.3, mood: 0.2, en: 0.35 },
  // Gate uses genre, style and (if present) Every Noise only. Mood never gates.
  gateLayer: { genre: 0.3, style: 0.7, en: 0.6 },
  gateThreshold: 0.12,
  gateFloor: 0.05,
  // Tag hierarchy: song tags count more than album tags, album more than artist.
  level: { track: 1.0, album: 0.7, artist: 0.4 },
  // Source trust
  source: { discogs: 1.0, musicbrainz: 1.0, lastfm: 0.6 },
  // Credit roles for personnel similarity
  role: { arranger: 1.0, producer: 1.0, conductor: 0.8, writer: 0.4, performer: 0.4, label: 0.6 } as Record<string, number>,
  // Feedback update during the yes/no round
  rocchioYes: 0.6,
  rocchioNo: 0.4,
  // Diversity
  mmrLambda: 0.8,
  maxPerArtist: 2,
  // Every Noise genre-distance kernel width (in normalized map units)
  enSigma: 0.08,
};
