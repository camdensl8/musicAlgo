import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { normalizeName } from "@/lib/tags";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ blocked: await deps().store.listBlocked() });
  } catch (e) {
    return fail(e);
  }
}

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

export async function DELETE(req: Request) {
  try {
    const { key } = (await req.json()) as { key?: string };
    if (!key) return fail(new Error("Missing artist"), 400);
    await deps().store.unblockArtist(key);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
