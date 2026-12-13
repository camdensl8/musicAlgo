import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { dealAnotherRound, publicView } from "@/lib/pipeline";

export const maxDuration = 60;

/** Deal another hand from the station, updated by everything kept and tossed so far. */
export async function POST(req: Request) {
  try {
    const { id } = (await req.json()) as { id: string };
    const d = deps();
    const s = await d.store.getSession(id);
    if (!s) return fail(new Error("Session not found"), 404);
    const next = await dealAnotherRound(s, { ...d, budgetMs: 20_000 });
    return NextResponse.json(publicView(next));
  } catch (e) {
    return fail(e, 400);
  }
}
