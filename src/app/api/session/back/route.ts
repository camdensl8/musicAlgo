import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { backsLeft, undoVerdict } from "@/lib/pipeline";

export const dynamic = "force-dynamic";

/** How many backs are left today. */
export async function GET() {
  try {
    return NextResponse.json({ left: await backsLeft(deps().store) });
  } catch (e) {
    return fail(e);
  }
}

/** Take back the answer on one card. */
export async function POST(req: Request) {
  try {
    const { id, key, unblock } = (await req.json()) as { id: string; key: string; unblock?: boolean };
    const { store } = deps();
    const s = await store.getSession(id);
    if (!s) return fail(new Error("Session not found"), 404);
    const left = await undoVerdict(s, key, store, !!unblock);
    return NextResponse.json({ left });
  } catch (e) {
    return fail(e, 400);
  }
}
