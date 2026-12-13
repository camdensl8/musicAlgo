import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { songKey } from "@/lib/tags";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return NextResponse.json({ results: [] });
  try {
    const results = await deps().sources.searchTracks(q, 8);
    return NextResponse.json({ results: results.map((r) => ({ ...r, key: songKey(r.artist, r.title) })) });
  } catch (e) {
    return fail(e);
  }
}
