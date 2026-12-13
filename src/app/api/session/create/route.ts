import { NextResponse } from "next/server";
import { deps, fail, missingKeys } from "@/lib/api";
import { newSession, publicView } from "@/lib/pipeline";
import type { TrackRef } from "@/lib/types";

export async function POST(req: Request) {
  const missing = missingKeys();
  if (missing.length) return fail(new Error(`Server is missing: ${missing.join(", ")}`), 503);
  try {
    const body = (await req.json()) as { prompt?: string; seeds?: TrackRef[]; previousId?: string };
    const { store } = deps();
    // Recast with the same bait: reuse seeds and prompt, and skip everything the earlier casts showed.
    const prev = body.previousId ? await store.getSession(body.previousId) : undefined;
    const seeds = (body.seeds ?? prev?.seeds ?? []).slice(0, 5).filter((s) => s.artist && s.title);
    if (seeds.length === 0) return fail(new Error("Pick at least one seed song"), 400);
    const prompt = (body.prompt ?? prev?.prompt ?? "").slice(0, 500);
    const avoid = prev ? [...new Set([...(prev.avoid ?? []), ...prev.round, ...prev.playlist])].slice(-2000) : [];
    const s = newSession(crypto.randomUUID(), prompt, seeds, { avoid, recast: prev ? (prev.recast ?? 0) + 1 : 0 });
    await store.saveSession(s);
    return NextResponse.json(publicView(s));
  } catch (e) {
    return fail(e);
  }
}
