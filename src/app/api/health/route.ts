import { NextResponse } from "next/server";
import { supabaseOrigin, userAgent } from "@/lib/config";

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
    checks.supabase = await supabaseCheck(supabaseOrigin(env.SUPABASE_URL), env.SUPABASE_SERVICE_ROLE_KEY);
    checks.collections = await tableCheck(supabaseOrigin(env.SUPABASE_URL), env.SUPABASE_SERVICE_ROLE_KEY);
  } else checks.supabase = { status: "missing" };
  checks.passcode = env.APP_PASSCODE ? { status: "ok" } : { status: "missing", detail: "site is open to anyone with the link" };

  return NextResponse.json({ checks });
}

/** Collections need the tables from supabase/migrations/0002_collections.sql. */
async function tableCheck(url: string, key: string): Promise<Check> {
  try {
    const res = await fetch(`${url.trim().replace(/\/$/, "")}/rest/v1/collections?select=id&limit=1`, {
      headers: { apikey: key.trim(), Authorization: `Bearer ${key.trim()}` },
      cache: "no-store",
    });
    if (res.ok) return { status: "ok" };
    const text = await res.text();
    if (res.status === 404 || /does not exist|PGRST205|schema cache/i.test(text))
      return { status: "missing", detail: "run supabase/migrations/0002_collections.sql in the Supabase SQL editor" };
    return { status: "error", detail: `HTTP ${res.status}: ${text.slice(0, 160)}` };
  } catch (e) {
    return { status: "error", detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Describes what kind of key and URL were entered (never their values) and why a query fails. */
function describeKey(key: string): string {
  const k = key.trim();
  if (k.startsWith("sb_secret_")) return "secret key";
  if (k.startsWith("sb_publishable_")) return "publishable key (wrong one: use the secret key)";
  const parts = k.split(".");
  if (parts.length === 3) {
    try {
      const role = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")).role;
      if (role === "service_role") return "service_role key";
      if (role === "anon") return "anon key (wrong one: use the service_role / secret key)";
      return `JWT with role ${role}`;
    } catch {
      return "unrecognized JWT";
    }
  }
  return "unrecognized key format";
}

function describeUrl(raw: string): { ok: boolean; note: string } {
  try {
    const u = new URL(raw.trim());
    if (!u.hostname.endsWith(".supabase.co")) return { ok: false, note: `host is ${u.hostname}, expected <project>.supabase.co` };
    if (u.pathname !== "/" && u.pathname !== "") return { ok: false, note: `URL has an extra path (${u.pathname}); remove everything after .supabase.co` };
    if (u.protocol !== "https:") return { ok: false, note: "URL should start with https://" };
    return { ok: true, note: "URL looks right" };
  } catch {
    return { ok: false, note: "not a valid URL (should look like https://abcd.supabase.co)" };
  }
}

async function supabaseCheck(url: string, key: string): Promise<Check> {
  const u = describeUrl(url);
  const k = describeKey(key);
  if (!u.ok) return { status: "error", detail: `${u.note}; key: ${k}` };
  try {
    const res = await fetch(`${url.trim().replace(/\/$/, "")}/rest/v1/blocklist?select=artist_key&limit=5`, {
      headers: { apikey: key.trim(), Authorization: `Bearer ${key.trim()}` },
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 200);
      try {
        const j = JSON.parse(text);
        msg = [j.code, j.message, j.hint].filter(Boolean).join(" | ");
      } catch {}
      return { status: "error", detail: `HTTP ${res.status}: ${msg}; key: ${k}; ${u.note}` };
    }
    const rows = JSON.parse(text) as unknown[];
    return { status: "ok", detail: `${rows.length} blocked artists; key: ${k}` };
  } catch (e) {
    return { status: "error", detail: `${e instanceof Error ? e.message : String(e)}; key: ${k}; ${u.note}` };
  }
}
