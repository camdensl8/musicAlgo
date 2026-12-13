import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { advance, publicView } from "@/lib/pipeline";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const { id } = (await req.json()) as { id: string };
    const d = deps();
    const s = await d.store.getSession(id);
    if (!s) return fail(new Error("Session not found"), 404);
    if (s.stage === "done" || s.stage === "error") return NextResponse.json(publicView(s));
    const next = await advance(s, d);
    return NextResponse.json(publicView(next));
  } catch (e) {
    return fail(e);
  }
}
