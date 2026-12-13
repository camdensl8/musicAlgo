import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { publicView } from "@/lib/pipeline";

/** Done with the keep/toss round: build the playlist (the browser keeps calling /advance). */
export async function POST(req: Request) {
  try {
    const { id } = (await req.json()) as { id: string };
    const { store } = deps();
    const s = await store.getSession(id);
    if (!s) return fail(new Error("Session not found"), 404);
    if (s.stage === "round") {
      s.finalRequested = true;
      s.stage = "final";
      s.message = "Reeling in";
      await store.saveSession(s);
    }
    return NextResponse.json(publicView(s));
  } catch (e) {
    return fail(e);
  }
}
