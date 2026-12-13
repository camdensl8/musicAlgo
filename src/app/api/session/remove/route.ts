import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { publicView, removeFromPlaylist } from "@/lib/pipeline";

/** Throw a song off the finished playlist (as a toss or as already known); the next-best song replaces it. */
export async function POST(req: Request) {
  try {
    const { id, key, verdict } = (await req.json()) as { id: string; key: string; verdict: "no" | "known" };
    if (verdict !== "no" && verdict !== "known") return fail(new Error("Bad verdict"), 400);
    const { store } = deps();
    const s = await store.getSession(id);
    if (!s) return fail(new Error("Session not found"), 404);
    return NextResponse.json(publicView(await removeFromPlaylist(s, key, verdict, store)));
  } catch (e) {
    return fail(e, 400);
  }
}
