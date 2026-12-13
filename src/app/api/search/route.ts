import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { songKey } from "@/lib/tags";

// Karaoke, tributes and backing tracks crowd out the real recordings in Deezer's search.
const KNOCKOFF = /karaoke|tribute|in the style of|as performed by|as made famous|backing track|instrumental version|cover version/i;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return NextResponse.json({ results: [] });
  try {
    const raw = await deps().sources.searchTracks(q, 25);
    const seen = new Set<string>();
    const results = raw
      .map((r) => ({ ...r, key: songKey(r.artist, r.title) }))
      .filter((r) => !KNOCKOFF.test(`${r.title} ${r.artist} ${r.album ?? ""}`))
      .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0)) // most-played version first
      .filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true))) // one row per song
      .slice(0, 8);
    return NextResponse.json({ results });
  } catch (e) {
    return fail(e);
  }
}
