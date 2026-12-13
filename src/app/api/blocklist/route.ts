import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { normalizeName } from "@/lib/tags";

export async function POST(req: Request) {
  try {
    const { artist } = (await req.json()) as { artist?: string };
    if (!artist) return fail(new Error("Missing artist"), 400);
    await deps().store.blockArtist(normalizeName(artist), artist);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
