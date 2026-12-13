/** Sparse vector: tag -> weight. */
export type SparseVec = Record<string, number>;

/**
 * yes = keep, no = toss,
 * known = already caught (know it, like it), known_no = already threw back (know it, don't like it)
 * skip = not for this prompt (fine song, wrong station): steers this cast only, never counted as a dislike
 */
export type Verdict = "yes" | "no" | "known" | "known_no" | "skip";

/** A song as the UI sees it. */
export interface TrackRef {
  key: string; // normalized "artist|title"
  title: string;
  artist: string;
  deezerId?: number;
  artistDeezerId?: number;
  album?: string;
  preview?: string | null;
  cover?: string | null;
  year?: number;
}

export interface Credit {
  name: string;
  role: string; // normalized role: arranger | producer | conductor | writer | label | performer
}

/** Everything the algorithm knows about one song. */
export interface TrackFeatures extends TrackRef {
  isrc?: string;
  yearSure?: boolean; // true when the year is MusicBrainz's original release date (not a reissue guess)
  genre: SparseVec; // broad genres
  style: SparseVec; // fine-grained styles / subgenres
  mood: SparseVec; // mood / vibe words
  artistStyle: SparseVec; // the artist's long-run identity (for genre-tourism detection)
  en: string[]; // Every Noise microgenres (artist level)
  enInferred: boolean; // true when en genres were voted in from similar artists
  credits: Credit[];
  label?: string;
  listeners?: number;
  playcount?: number;
  artistListeners?: number;
  artistPlaycount?: number;
  artistTopTrackPlaycount?: number;
  discogs?: { have: number; want: number; rating?: number; ratingCount?: number; releaseId?: number };
  coSim: number; // co-listening similarity to the seeds, 0..1
  via: string[]; // how the candidate was found
}

export interface StationProfile {
  genre: SparseVec;
  style: SparseVec;
  mood: SparseVec;
  en: string[];
  credits: Record<string, number>; // "role|name" -> weight
  yearMean?: number;
  yearWindow: number;
  yearSoft?: boolean; // station era is a guess: only nudge, never exclude
  excludeTags: string[];
  excludeArtists: string[];
  promptTerms: string[]; // genre/style words from the prompt, matched against real tags at scoring time
  obscurity: number; // 0 = neutral, >0 = prefer less-played songs, <0 = allow hits
}

export interface ScoreBreakdown {
  total: number;
  attr: number;
  pers: number;
  co: number;
  taste: number;
  tacky: number;
  gate: number;
  passed: boolean;
  laneOnly?: boolean; // failed only the genre lane
  reasons: string[];
}

export type Stage =
  | "resolve"
  | "candidates"
  | "prefilter"
  | "enrich"
  | "round"
  | "final"
  | "done"
  | "error";

export interface CandidateStub {
  key: string;
  artist: string;
  title: string;
  coSim: number;
  via: string[];
  pre?: number; // prefilter score
}

export type Task =
  | { kind: "simTracks"; artist: string; title: string }
  | { kind: "simArtists"; artist: string }
  | { kind: "artistTop"; artist: string; coSim: number; via: string }
  | { kind: "tagTop"; tag: string; page: number }
  | { kind: "dzRelated"; id: number }
  | { kind: "dzTop"; id: number; name: string; coSim: number }
  | { kind: "dzRadio"; id: number }
  | { kind: "enGenres" };

export interface SessionState {
  id: string;
  prompt: string;
  seeds: TrackRef[];
  stage: Stage;
  message: string;
  profile?: StationProfile;
  seedFeatures: TrackFeatures[];
  tasks: Task[];
  stubs: CandidateStub[];
  artistTags: Record<string, { name: string; count: number }[]>;
  queue: string[]; // stub keys waiting for enrichment, in priority order
  enriched: Record<string, TrackFeatures>;
  failed: string[];
  round: string[]; // keys shown in the yes/no round
  verdicts: Record<string, Verdict>;
  strong?: Record<string, boolean>; // Trophy (strong keep) or Toss far (strong toss)
  playlist: string[];
  why: Record<string, string[]>; // short reasons shown on each card
  finalRequested: boolean;
  finalStartedAt?: number;
  avoid?: string[]; // songs from earlier casts with the same bait (recast)
  collectionId?: string; // fishing for a collection: keeps go into it, it supplies the bait
  collectionName?: string;
  roundStart?: number; // index in round[] where the current hand starts (earlier hands come before it)
  hands?: number; // how many hands have been dealt
  reserve?: string[]; // next-best songs, used to refill the playlist when you throw one back
  recast?: number; // how many times this bait has been recast
  error?: string;
  createdAt: number;
}
