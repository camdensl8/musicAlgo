/**
 * Loads Every Noise at Once data into Supabase (tables en_genres, en_artist_genres).
 *
 * The site's robots.txt disallows automated access to its genre map, so this script does
 * not crawl. It loads a data file you obtained with permission (for example from Glenn
 * McDonald). Put it at data/everynoise/everynoise.json in this shape:
 *
 *   {
 *     "genres":  [{ "genre": "adult standards", "x": 1065, "y": 3624, "color": "#a48b2e" }, ...],
 *     "artists": [{ "artist": "Tony Bennett", "genres": ["adult standards", "vocal jazz"] }, ...]
 *   }
 *
 * x / y are map positions (any units; the app normalizes them). color is optional.
 *
 * Run:  SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run import:everynoise [path]
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { normalizeName, normalizeTag } from "../src/lib/tags";

interface GenreIn {
  genre: string;
  x: number;
  y: number;
  color?: string;
}
interface ArtistIn {
  artist: string;
  genres: string[];
}

async function main() {
  const path = process.argv[2] ?? "data/everynoise/everynoise.json";
  const url = process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL).origin : undefined;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");

  const data = JSON.parse(readFileSync(path, "utf8")) as { genres: GenreIn[]; artists: ArtistIn[] };
  if (!Array.isArray(data.genres) || data.genres.length < 100) throw new Error(`Expected a genres list, got ${data.genres?.length ?? 0}`);

  const db = createClient(url, key, { auth: { persistSession: false } });
  const hex = (c?: string) => {
    const m = c?.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    return m ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) } : { r: null, g: null, b: null };
  };

  const genres = data.genres.map((g) => ({ genre: normalizeTag(g.genre), x: g.x, y: g.y, ...hex(g.color) }));
  for (let i = 0; i < genres.length; i += 500) {
    const { error } = await db.from("en_genres").upsert(genres.slice(i, i + 500));
    if (error) throw error;
  }
  console.log(`genres: ${genres.length}`);

  const known = new Set(genres.map((g) => g.genre));
  const rows = data.artists.flatMap((a) =>
    a.genres.map((g) => normalizeTag(g)).filter((g) => known.has(g)).map((genre) => ({ artist_key: normalizeName(a.artist), artist: a.artist, genre })),
  );
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await db.from("en_artist_genres").upsert(rows.slice(i, i + 1000));
    if (error) throw error;
    process.stdout.write(`\rartist-genre links: ${Math.min(i + 1000, rows.length)} / ${rows.length}`);
  }
  console.log("\ndone");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
