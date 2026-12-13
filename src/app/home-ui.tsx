"use client";

import { useCallback, useEffect, useState } from "react";

interface Recent {
  id: string;
  prompt: string;
  stage: string;
  seeds: { artist: string; title: string }[];
  songs: number;
  kept: number;
  collectionName?: string;
  recast?: number;
  updatedAt: string;
}
interface HomeData {
  recent: Recent[];
  collections: { id: string; name: string; count: number; newCount: number }[];
  collectionsError: string | null;
  blocked: { key: string; artist: string }[];
  stats: { kept: number; trophies: number; tossed: number; tossedFar: number; known: number };
  trophies: { artist: string; title: string }[];
}
type Health = Record<string, { status: "ok" | "missing" | "error"; detail?: string }>;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("Locked");
  }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

const RANKS = ["A", "K", "Q", "J", "10", "9", "8"];
const SUITS = ["♠", "♥", "♦", "♣"];
/** A playing-card index for a song: rank from its position, suit from its name. */
export function cardIndex(i: number, key: string) {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const suit = SUITS[h % 4];
  return { rank: RANKS[i % RANKS.length], suit, red: suit === "♥" || suit === "♦" };
}

export function Corners({ rank, suit }: { rank: string; suit: string }) {
  return (
    <>
      <span className="corner tl" aria-hidden="true">
        <b>{rank}</b>
        <i>{suit}</i>
      </span>
      <span className="corner br" aria-hidden="true">
        <b>{rank}</b>
        <i>{suit}</i>
      </span>
    </>
  );
}

const SERVICE_NAMES: Record<string, string> = {
  deezer: "Deezer (songs and previews)",
  musicbrainz: "MusicBrainz (release years)",
  discogs: "Discogs (styles)",
  lastfm: "Last.fm (optional)",
  supabase: "Database",
  collections: "Collections",
  contactEmail: "Contact email",
  passcode: "Passcode",
};

function when(iso: string) {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function castName(r: Recent) {
  if (r.collectionName) return `Fishing ${r.collectionName}`;
  if (r.prompt) return r.prompt;
  return r.seeds.map((s) => s.title).join(", ") || "Untitled cast";
}

export function HomeScreen({
  lastSession,
  onNewCast,
  onOpenSession,
  onCollections,
  onOpenCollection,
  onFishCollection,
}: {
  lastSession: string | null;
  onNewCast: () => void;
  onOpenSession: (id: string) => void;
  onCollections: () => void;
  onOpenCollection: (id: string) => void;
  onFishCollection: (id: string) => void;
}) {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [newBlock, setNewBlock] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await api<HomeData>("/api/home"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
    api<{ checks: Health }>("/api/health")
      .then((h) => setHealth(h.checks))
      .catch(() => setHealth(null));
  }, [load]);

  const block = async () => {
    const artist = newBlock.trim();
    if (!artist) return;
    setNewBlock("");
    await api("/api/blocklist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ artist }) }).catch(() => {});
    load();
  };
  const unblock = async (key: string) => {
    if (data) setData({ ...data, blocked: data.blocked.filter((b) => b.key !== key) });
    await api("/api/blocklist", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) }).catch(() => {});
  };

  const last = lastSession ? data?.recent.find((r) => r.id === lastSession) : undefined;
  const trophies = data?.trophies ?? [];

  return (
    <div className="home">
      <section className="sheet paper hero">
        <div className="hero-text">
          <h1>Gone fishing</h1>
          <p className="sub">Bait a line with a few songs and a description. Keep or toss what bites, then reel in a playlist.</p>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={onNewCast}>
              New cast
            </button>
            {lastSession && (
              <button className="btn btn-ghost" onClick={() => onOpenSession(lastSession)}>
                {last ? `Pick up: ${castName(last).slice(0, 28)}${castName(last).length > 28 ? "…" : ""}` : "Pick up your last cast"}
              </button>
            )}
          </div>
        </div>
        <div className="fan" aria-label="Recent trophies">
          {[...trophies.slice(0, 5), ...Array<null>(Math.max(0, 3 - trophies.length)).fill(null)].map((t, i, all) => {
            const off = i - (all.length - 1) / 2;
            const idx = cardIndex(i, t ? `${t.artist}|${t.title}` : `back${i}`);
            return (
              <div
                key={i}
                className={`pcard mini ${t ? (idx.red ? "red" : "black") : "back"}`}
                style={{ transform: `translateX(${off * 58}px) rotate(${off * 9}deg)`, zIndex: i }}
                title={t ? `${t.title} by ${t.artist}` : undefined}
              >
                {t && (
                  <>
                    <Corners rank={idx.rank} suit={idx.suit} />
                    <span className="pip" aria-hidden="true">
                      {idx.suit}
                    </span>
                    <strong>{t.title}</strong>
                    <small>{t.artist}</small>
                  </>
                )}
              </div>
            );
          })}
          <p className="fan-label">{trophies.length ? "Latest trophies" : "Trophies land here"}</p>
        </div>
      </section>

      {error && <p className="error-text home-wide">{error}</p>}

      <div className="home-col">
        <section className="sheet paper">
          <h2>Recent casts</h2>
          {!data ? (
            <p className="sub">Loading…</p>
          ) : data.recent.length === 0 ? (
            <p className="sub">Nothing yet. Your casts show up here.</p>
          ) : (
            <ul className="ledger">
              {data.recent.map((r) => (
                <li key={r.id}>
                  <button className="ledger-row" onClick={() => onOpenSession(r.id)}>
                    <span className="ledger-main">{castName(r)}</span>
                    <span className="ledger-note">
                      {r.stage === "done" ? `${r.songs} songs` : r.stage === "round" ? "mid-hand" : r.stage === "error" ? "snagged" : "casting"}
                      {r.recast ? ` · recast ${r.recast}` : ""} · {when(r.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="sheet paper">
          <h2>Tally</h2>
          {data && (
            <div className="tally">
              <div>
                <b>{data.stats.kept}</b>
                <span>kept</span>
              </div>
              <div>
                <b className="gold">{data.stats.trophies}</b>
                <span>trophies</span>
              </div>
              <div>
                <b className="red">{data.stats.tossed}</b>
                <span>tossed</span>
              </div>
              <div>
                <b className="red">{data.stats.tossedFar}</b>
                <span>tossed far</span>
              </div>
              <div>
                <b>{data.stats.known}</b>
                <span>already knew</span>
              </div>
            </div>
          )}
        </section>
      </div>

      <div className="home-col">
        <section className="sheet paper">
          <h2>Collections</h2>
          {data?.collectionsError ? (
            <p className="error-text">Collections aren&apos;t set up in the database yet. Run the collections SQL in Supabase, then refresh.</p>
          ) : !data ? (
            <p className="sub">Loading…</p>
          ) : data.collections.length === 0 ? (
            <p className="sub">No collections yet. Save a catch to one, or start one here.</p>
          ) : (
            <ul className="ledger">
              {data.collections.map((c) => (
                <li key={c.id}>
                  <button className="ledger-row" onClick={() => onOpenCollection(c.id)}>
                    <span className="ledger-main">{c.name}</span>
                    <span className="ledger-note">
                      {c.count} songs{c.newCount ? ` · ${c.newCount} new` : ""}
                    </span>
                  </button>
                  <button className="linklike fish-link" onClick={() => onFishCollection(c.id)} disabled={c.count === 0}>
                    fish it
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="btn-row">
            <button className="btn btn-ghost small-btn" onClick={onCollections}>
              All collections
            </button>
          </div>
        </section>

        <section className="sheet paper">
          <h2>Never these artists</h2>
          <div className="bait">
            {data?.blocked.map((b) => (
              <span className="bait-chip" key={b.key}>
                <span>{b.artist}</span>
                <button onClick={() => unblock(b.key)} aria-label={`Allow ${b.artist} again`}>
                  ×
                </button>
              </span>
            ))}
          </div>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              block();
            }}
          >
            <input className="input" placeholder="Add an artist" value={newBlock} onChange={(e) => setNewBlock(e.target.value)} />
            <button className="btn btn-ghost small-btn" type="submit" disabled={!newBlock.trim()}>
              Block
            </button>
          </form>
        </section>

        <section className="sheet paper">
          <h2>Tackle check</h2>
          {!health ? (
            <p className="sub">Checking…</p>
          ) : (
            <ul className="checks">
              {Object.entries(health).map(([k, c]) => (
                <li key={k} title={c.detail}>
                  <span className={`mark ${c.status}`}>{c.status === "ok" ? "✓" : c.status === "missing" ? "–" : "✗"}</span>
                  {SERVICE_NAMES[k] ?? k}
                  {c.status !== "ok" && c.detail ? <small>{c.detail}</small> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
