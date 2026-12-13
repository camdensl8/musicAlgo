import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { userAgent } from "@/lib/config";

export const dynamic = "force-dynamic";

type Check = { status: "ok" | "missing" | "error"; detail?: string };

async function probe(url: string, headers: Record<string, string> = {}): Promise<Check> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": userAgent(), Accept: "application/json", ...headers }, cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { status: "error", detail: `HTTP ${res.status}${body?.message ? `: ${body.message}` : ""}` };
    if (body && typeof body === "object" && "error" in body) return { status: "error", detail: String(body.message ?? body.error) };
    return { status: "ok" };
  } catch (e) {
    return { status: "error", detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Reports which services are configured and reachable. Never returns key values. */
export async function GET() {
  const env = process.env;
  const checks: Record<string, Check> = {};

  checks.deezer = await probe("https://api.deezer.com/search?q=sinatra&limit=1");
  checks.lastfm = env.LASTFM_API_KEY
    ? await probe(`https://ws.audioscrobbler.com/2.0/?method=artist.getinfo&artist=Frank%20Sinatra&format=json&api_key=${encodeURIComponent(env.LASTFM_API_KEY)}`)
    : { status: "missing", detail: "optional: stations work without it, but Last.fm adds similar songs and mood tags" };
  checks.contactEmail = env.CONTACT_EMAIL ? { status: "ok" } : { status: "missing" };
  checks.musicbrainz = env.CONTACT_EMAIL
    ? await probe("https://musicbrainz.org/ws/2/artist/?query=artist:%22frank%20sinatra%22&limit=1&fmt=json")
    : { status: "missing", detail: "needs CONTACT_EMAIL" };
  checks.discogs = env.DISCOGS_TOKEN
    ? await probe("https://api.discogs.com/database/search?artist=Frank%20Sinatra&track=Summer%20Wind&type=release&per_page=1", {
        Authorization: `Discogs token=${env.DISCOGS_TOKEN}`,
      })
    : { status: "missing" };
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
      const { count, error } = await db.from("blocklist").select("artist_key", { count: "exact", head: true });
      checks.supabase = error ? { status: "error", detail: error.message } : { status: "ok", detail: `${count ?? 0} blocked artists` };
    } catch (e) {
      checks.supabase = { status: "error", detail: e instanceof Error ? e.message : String(e) };
    }
  } else checks.supabase = { status: "missing" };
  checks.passcode = env.APP_PASSCODE ? { status: "ok" } : { status: "missing", detail: "site is open to anyone with the link" };

  return NextResponse.json({ checks });
}
