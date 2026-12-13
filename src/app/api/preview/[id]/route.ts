import { NextResponse } from "next/server";

/**
 * Plays a Deezer 30-second preview. Deezer's preview links are signed and expire after a few minutes,
 * so instead of storing them, each play fetches a fresh link and redirects the audio player to it.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  try {
    const res = await fetch(`https://api.deezer.com/track/${id}`, { cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as { preview?: string };
    if (!body.preview) return NextResponse.json({ error: "No preview for this song" }, { status: 404 });
    const r = NextResponse.redirect(body.preview, 302);
    r.headers.set("Cache-Control", "no-store");
    return r;
  } catch {
    return NextResponse.json({ error: "Preview unavailable" }, { status: 502 });
  }
}
