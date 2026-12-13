import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { publicView, recordVerdict } from "@/lib/pipeline";
import type { Verdict } from "@/lib/types";

export async function POST(req: Request) {
  try {
    const { id, key, verdict, strong } = (await req.json()) as { id: string; key: string; verdict: Verdict; strong?: boolean };
    if (!["yes", "no", "known", "known_no", "skip"].includes(verdict)) return fail(new Error("Bad verdict"), 400);
    const { store } = deps();
    const s = await store.getSession(id);
    if (!s) return fail(new Error("Session not found"), 404);
    await recordVerdict(s, key, verdict, store, !!strong);
    await store.saveSession(s);
    return NextResponse.json(publicView(s));
  } catch (e) {
    return fail(e, 400);
  }
}
