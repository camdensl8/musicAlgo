import { NextResponse } from "next/server";
import { deps, fail, missingKeys } from "@/lib/api";
import { newSession, publicView } from "@/lib/pipeline";
import type { TrackRef } from "@/lib/types";

export async function POST(req: Request) {
  const missing = missingKeys();
  if (missing.length) return fail(new Error(`Server is missing: ${missing.join(", ")}`), 503);
  try {
    const body = (await req.json()) as { prompt?: string; seeds?: TrackRef[] };
    const seeds = (body.seeds ?? []).slice(0, 5).filter((s) => s.artist && s.title);
    if (seeds.length === 0) return fail(new Error("Pick at least one seed song"), 400);
    const { store } = deps();
    const s = newSession(crypto.randomUUID(), (body.prompt ?? "").slice(0, 500), seeds);
    await store.saveSession(s);
    return NextResponse.json(publicView(s));
  } catch (e) {
    return fail(e);
  }
}
