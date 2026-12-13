import { NextResponse } from "next/server";
import { deps, fail, missingKeys } from "@/lib/api";
import { pickBait } from "@/lib/collections";
import { newSession, publicView } from "@/lib/pipeline";
import type { TrackRef } from "@/lib/types";

export async function POST(req: Request) {
  const missing = missingKeys();
  if (missing.length) return fail(new Error(`Server is missing: ${missing.join(", ")}`), 503);
  try {
    const body = (await req.json()) as { prompt?: string; seeds?: TrackRef[]; previousId?: string; collectionId?: string };
    const { store } = deps();

    // Fishing a collection: its songs are the bait, its keeps flow back into it.
    if (body.collectionId) {
      const col = await store.getCollection(body.collectionId);
      if (!col) return fail(new Error("Collection not found"), 404);
      const songs = await store.collectionSongs(col.id);
      if (songs.length === 0) return fail(new Error("Add a few songs to this collection first"), 400);
      const s = newSession(crypto.randomUUID(), (body.prompt ?? "").slice(0, 500), pickBait(songs), {
        collectionId: col.id,
        collectionName: col.name,
      });
      await store.saveSession(s);
      return NextResponse.json(publicView(s));
    }

    // Recast with the same bait: reuse seeds and prompt, and skip everything the earlier casts showed.
    const prev = body.previousId ? await store.getSession(body.previousId) : undefined;
    // A collection recast picks fresh bait from the collection.
    const prevBait = prev?.collectionId ? pickBait(await store.collectionSongs(prev.collectionId)) : prev?.seeds;
    const seeds = (body.seeds ?? prevBait ?? []).slice(0, 5).filter((s) => s.artist && s.title);
    if (seeds.length === 0) return fail(new Error("Pick at least one seed song"), 400);
    const prompt = (body.prompt ?? prev?.prompt ?? "").slice(0, 500);
    const avoid = prev ? [...new Set([...(prev.avoid ?? []), ...prev.round, ...prev.playlist])].slice(-2000) : [];
    const s = newSession(crypto.randomUUID(), prompt, seeds, {
      avoid,
      recast: prev ? (prev.recast ?? 0) + 1 : 0,
      collectionId: prev?.collectionId,
      collectionName: prev?.collectionName,
    });
    await store.saveSession(s);
    return NextResponse.json(publicView(s));
  } catch (e) {
    return fail(e);
  }
}
