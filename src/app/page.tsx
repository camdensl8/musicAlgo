"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CollectionDetail, CollectionsList, SaveToCollection } from "./collections-ui";
import { Corners, HomeScreen, cardIndex } from "./home-ui";

type Verdict = "yes" | "no" | "known" | "known_no" | "skip";
interface Card {
  key: string;
  title: string;
  artist: string;
  album?: string;
  year?: number;
  preview?: string | null;
  cover?: string | null;
  verdict: Verdict | null;
  strong?: boolean;
  why: string[];
}
interface Seed {
  key: string;
  title: string;
  artist: string;
  deezerId?: number;
  artistDeezerId?: number;
  album?: string;
  preview?: string | null;
  cover?: string | null;
}
interface View {
  id: string;
  stage: string;
  message: string;
  error?: string;
  progress: number;
  seeds: Seed[];
  prompt?: string;
  recast?: number;
  hand?: number;
  collectionId?: string | null;
  collectionName?: string | null;
  keptBefore?: number;
  reserveLeft?: number;
  round: Card[];
  playlist: Card[];
}
type Phase = "home" | "rig" | "casting" | "hand" | "reeling" | "catch" | "collections" | "collection";

const SESSION_KEY = "musicAlgo.session";
const store = {
  get: () => {
    try {
      return localStorage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v) localStorage.setItem(SESSION_KEY, v);
      else localStorage.removeItem(SESSION_KEY);
    } catch {}
  },
};

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("Locked");
  }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

function phaseFor(stage: string): Phase {
  if (stage === "round") return "hand";
  if (stage === "final") return "reeling";
  if (stage === "done") return "catch";
  return "casting";
}

export default function Home() {
  const [phase, setPhase] = useState<Phase>("home");
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  useEffect(() => {
    alive.current = true;
    audio.current = new Audio();
    audio.current.addEventListener("ended", () => setPlaying(null));
    return () => {
      alive.current = false;
      audio.current?.pause();
    };
  }, []);

  const togglePlay = useCallback((key: string, url?: string | null) => {
    const a = audio.current;
    if (!a || !url) return;
    if (playing === key) {
      a.pause();
      setPlaying(null);
      return;
    }
    a.src = url;
    a.play().then(() => setPlaying(key)).catch(() => setPlaying(null));
  }, [playing]);

  const stopAudio = useCallback(() => {
    audio.current?.pause();
    setPlaying(null);
  }, []);

  /** Keep calling the server until the pipeline reaches a stage that needs you. */
  const pump = useCallback(async (id: string) => {
    for (;;) {
      if (!alive.current) return;
      const v = await post<View>("/api/session/advance", { id });
      if (!alive.current) return;
      setView(v);
      if (v.stage === "error") throw new Error(v.error ?? "Something went wrong");
      if (v.stage === "round" || v.stage === "done") {
        setPhase(phaseFor(v.stage));
        return;
      }
    }
  }, []);

  // The last cast, offered on the home page after a refresh.
  const [lastSession, setLastSession] = useState<string | null>(null);
  useEffect(() => setLastSession(store.get()), []);

  /** Open a past or unfinished cast from the home page. */
  const openSession = async (id: string) => {
    stopAudio();
    setError(null);
    setView(null);
    store.set(id);
    setPhase("casting");
    try {
      await pump(id);
    } catch (e) {
      store.set(null);
      setLastSession(null);
      setPhase("home");
      setError(e instanceof Error && e.message !== "Session not found" ? e.message : null);
    }
  };

  const goHome = () => {
    stopAudio();
    setLastSession(store.get());
    setRigStart(null);
    setPhase("home");
  };

  const cast = async (prompt: string, seeds: Seed[], previousId?: string) => {
    setError(null);
    stopAudio();
    try {
      const v = await post<View>("/api/session/create", previousId ? { previousId } : { prompt, seeds });
      store.set(v.id);
      setView(v);
      setPhase("casting");
      await pump(v.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("rig");
    }
  };

  const reelIn = async () => {
    if (!view) return;
    stopAudio();
    setPhase("reeling");
    try {
      await post("/api/session/finish", { id: view.id });
      await pump(view.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const [rigStart, setRigStart] = useState<{ prompt: string; seeds: Seed[] } | null>(null);
  const [openCollection, setOpenCollection] = useState<string | null>(null);
  const showCollections = () => {
    stopAudio();
    setPhase("collections");
  };

  /** Fish a collection: its songs are the bait and every keep goes into it. */
  const fishCollection = async (collectionId: string, prompt = "") => {
    setError(null);
    stopAudio();
    setPhase("casting");
    setView(null);
    try {
      const v = await post<View>("/api/session/create", { collectionId, prompt });
      store.set(v.id);
      setView(v);
      await pump(v.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("collections");
    }
  };

  const startOver = () => {
    stopAudio();
    store.set(null);
    setView(null);
    setError(null);
    setRigStart(null);
    setPhase("rig");
  };

  /** Deal another hand, shaped by everything kept and tossed so far. */
  const anotherRound = async () => {
    if (!view) return;
    stopAudio();
    setView({ ...view, message: "Dealing another hand", progress: 0.8 });
    setPhase("casting");
    try {
      const v = await post<View>("/api/session/another", { id: view.id });
      setView(v);
      setPhase("hand");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Throw a song off the finished playlist; the next-best song replaces it. */
  const removeSong = async (key: string, verdict: "no" | "known") => {
    if (!view) return;
    if (playing === key) stopAudio();
    setView({ ...view, playlist: view.playlist.filter((c) => c.key !== key) }); // feels instant
    try {
      setView(await post<View>("/api/session/remove", { id: view.id, key, verdict }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Same seeds and description, new water. */
  const recastSame = () => {
    if (!view) return;
    setPhase("casting");
    cast("", [], view.id);
  };

  /** Back to setup with the current bait filled in, to tweak it. */
  const changeBait = () => {
    if (!view) return;
    stopAudio();
    store.set(null);
    if (view.collectionId) {
      // A collection's prompt lives on its page, next to "Fish this collection".
      setOpenCollection(view.collectionId);
      setView(null);
      setPhase("collection");
      return;
    }
    setRigStart({ prompt: view.prompt ?? "", seeds: view.seeds });
    setView(null);
    setError(null);
    setPhase("rig");
  };

  return (
    <main className="app">
      <button className="wordmark" onClick={goHome}>
        musicAlgo
      </button>
      {phase !== "home" && phase !== "casting" && phase !== "reeling" && (
        <button className="btn btn-ghost nav-btn" onClick={goHome}>
          Home
        </button>
      )}
      {phase === "home" && (
        <HomeScreen
          lastSession={lastSession}
          onNewCast={() => {
            setRigStart(null);
            setPhase("rig");
          }}
          onOpenSession={openSession}
          onCollections={showCollections}
          onOpenCollection={(id) => {
            setOpenCollection(id);
            setPhase("collection");
          }}
          onFishCollection={(id) => fishCollection(id)}
        />
      )}
      {phase === "collections" && (
        <CollectionsList
          onOpen={(id) => {
            setOpenCollection(id);
            setPhase("collection");
          }}
          onFish={(id) => fishCollection(id)}
          onBack={goHome}
        />
      )}
      {phase === "collection" && openCollection && (
        <CollectionDetail id={openCollection} onFish={fishCollection} onBack={() => setPhase("collections")} />
      )}
      {phase === "rig" && <Rig key={rigStart ? "edit" : "new"} onCast={cast} error={error} initial={rigStart} />}
      {(phase === "casting" || phase === "reeling") && (
        <Bobber message={view?.message ?? "Rigging the line"} progress={view?.progress ?? 0.05} error={error} onReset={startOver} />
      )}
      {phase === "hand" && view && (
        <Hand
          key={`${view.id}-${view.hand ?? 1}`}
          view={view}
          playing={playing}
          togglePlay={togglePlay}
          onReelIn={reelIn}
          onAnother={anotherRound}
          onRecast={recastSame}
          onChangeBait={changeBait}
        />
      )}
      {phase === "catch" && view && (
        <Catch
          view={view}
          playing={playing}
          togglePlay={togglePlay}
          onReset={startOver}
          onRecast={recastSame}
          onChangeBait={changeBait}
          onRemove={removeSong}
        />
      )}
    </main>
  );
}

/* ------------------------------------------------------------------ setup */

function Rig({
  onCast,
  error,
  initial,
}: {
  onCast: (prompt: string, seeds: Seed[]) => void;
  error: string | null;
  initial: { prompt: string; seeds: Seed[] } | null;
}) {
  const [prompt, setPrompt] = useState(initial?.prompt ?? "");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Seed[]>([]);
  const [seeds, setSeeds] = useState<Seed[]>(initial?.seeds ?? []);
  const [busy, setBusy] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        if (res.status === 401) {
          window.location.href = "/login";
          return;
        }
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Search failed");
        setResults(data.results ?? []);
        setSearchErr(null);
      } catch (e) {
        setSearchErr(e instanceof Error ? e.message : "Search failed");
      }
    }, 280);
    return () => clearTimeout(t);
  }, [q]);

  const add = (s: Seed) => {
    if (seeds.length >= 5 || seeds.some((x) => x.key === s.key)) return;
    setSeeds([...seeds, s]);
    setQ("");
    setResults([]);
  };

  return (
    <section className="panel paper">
      <h1>What are you fishing for?</h1>
      <p className="sub">Describe the water, bait the hook with a few songs you love, and cast.</p>

      <label className="field" htmlFor="prompt">
        The water <span>(optional)</span>
      </label>
      <textarea
        id="prompt"
        className="input"
        placeholder="late night 50s crooners, deep cuts, no ballads"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        maxLength={500}
      />

      <label className="field" htmlFor="bait">
        Bait <span>(1 to 5 songs)</span>
      </label>
      <input
        id="bait"
        className="input"
        placeholder={seeds.length >= 5 ? "Five is plenty" : "Search a song or artist"}
        value={q}
        disabled={seeds.length >= 5}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
      />
      {searchErr && <p className="error-text">{searchErr}</p>}
      {results.length > 0 && (
        <ul className="results" role="listbox">
          {results.map((r) => (
            <li key={`${r.deezerId}-${r.key}`} className="result" role="option" aria-selected={false} tabIndex={0} onClick={() => add(r)} onKeyDown={(e) => e.key === "Enter" && add(r)}>
              {r.cover ? <img src={r.cover} alt="" /> : <div className="thumb" />}
              <div className="meta">
                <div className="title-line">{r.title}</div>
                <div className="artist-line">{r.artist}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {seeds.length > 0 && (
        <div className="bait">
          {seeds.map((s) => (
            <span key={s.key} className="bait-chip">
              {s.cover && <img src={s.cover} alt="" />}
              <span>
                {s.title} · {s.artist}
              </span>
              <button aria-label={`Remove ${s.title}`} onClick={() => setSeeds(seeds.filter((x) => x.key !== s.key))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {error && <p className="error-text">{error}</p>}
      <div className="btn-row">
        <button
          className="btn btn-primary"
          disabled={seeds.length === 0 || busy}
          onClick={async () => {
            setBusy(true);
            await onCast(prompt, seeds);
            setBusy(false);
          }}
        >
          Cast
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ waiting */

function Bobber({ message, progress, error, onReset }: { message: string; progress: number; error: string | null; onReset: () => void }) {
  return (
    <section className="casting">
      <div className="status-pill paper" role="status" aria-live="polite">
        {error ? "The line snapped" : message}
        {!error && (
          <div className="progress">
            <div style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}
        {error && (
          <>
            <p className="error-text" style={{ fontFamily: "var(--body)", fontSize: 14 }}>
              {error}
            </p>
            <button className="btn btn-ghost" onClick={onReset}>
              Start over
            </button>
          </>
        )}
      </div>
      <div className="bobber-wrap">
        <div className="line" />
        <div className="ripple" />
        <div className="ripple r2" />
        <svg className="bobber" viewBox="0 0 34 46" aria-hidden="true">
          <rect x="15.5" y="0" width="3" height="10" rx="1.5" fill="#f5efe0" />
          <path d="M17 8 C 30 8 31 22 17 22 C 3 22 4 8 17 8 Z" fill="#c8402b" />
          <path d="M17 22 C 31 22 30 38 17 40 C 4 38 3 22 17 22 Z" fill="#f8f4ea" />
          <ellipse cx="12" cy="13" rx="3" ry="2" fill="#fff" opacity="0.5" />
        </svg>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the hand of cards */

function Hand({
  view,
  playing,
  togglePlay,
  onReelIn,
  onAnother,
  onRecast,
  onChangeBait,
}: {
  view: View;
  playing: string | null;
  togglePlay: (key: string, url?: string | null) => void;
  onReelIn: () => void;
  onAnother: () => void;
  onRecast: () => void;
  onChangeBait: () => void;
}) {
  const [cards, setCards] = useState<Card[]>(view.round);
  const [exiting, setExiting] = useState<Record<string, string>>({}); // exit animation per card
  const [drag, setDrag] = useState<{ key: string; x: number; startX: number } | null>(null);
  const [bump, setBump] = useState(false);
  const [splashes, setSplashes] = useState<{ id: number; x: number; y: number }[]>([]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const engaged = useRef(false);
  // Answers in this hand, newest last, so Back can take them back (3 backs a day).
  const history = useRef<{ key: string; verdict: Verdict; strong: boolean; blocked: boolean }[]>([]);
  const [historyLen, setHistoryLen] = useState(0);
  const [backs, setBacks] = useState<number | null>(null);
  useEffect(() => {
    fetch("/api/session/back", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => typeof d.left === "number" && setBacks(d.left))
      .catch(() => {});
  }, []);

  const pending = cards.filter((c) => !c.verdict && !exiting[c.key]);
  const active = pending[0];
  const idle = pending.slice(1, 7);
  const keptHere = cards.filter((c) => c.verdict === "yes").length;
  const kept = (view.keptBefore ?? 0) + keptHere;

  const decide = useCallback(
    (card: Card, verdict: Verdict, alsoBlock = false, strong = false) => {
      const anim =
        verdict === "yes" ? (strong ? "trophy" : "keep") : verdict === "no" ? (strong ? "tossfar" : "toss") : verdict === "known_no" ? "toss" : "known";
      setExiting((e) => ({ ...e, [card.key]: anim }));
      setDrag(null);
      history.current.push({ key: card.key, verdict, strong, blocked: alsoBlock });
      setHistoryLen(history.current.length);
      if (verdict === "no" || verdict === "known_no") {
        setTimeout(() => {
          const id = Date.now();
          setSplashes((s) => [...s, { id, x: window.innerWidth * (0.22 + Math.random() * 0.2), y: window.innerHeight * (0.6 + Math.random() * 0.08) }]);
          setTimeout(() => setSplashes((s) => s.filter((x) => x.id !== id)), 950);
        }, 420);
      }
      if (verdict === "yes") setTimeout(() => (setBump(true), setTimeout(() => setBump(false), 420)), 380);
      setTimeout(() => {
        setCards((cs) => cs.map((c) => (c.key === card.key ? { ...c, verdict, strong } : c)));
        setExiting((e) => {
          const { [card.key]: _, ...rest } = e;
          return rest;
        });
      }, 470);
      // Answers go to the server one at a time so none overwrite each other.
      queue.current = queue.current
        .then(async () => {
          if (alsoBlock) await post("/api/blocklist", { artist: card.artist });
          await post("/api/session/verdict", { id: view.id, key: card.key, verdict, strong });
        })
        .catch(() => {});
      // Keep the music going if you were listening.
      const next = pending.find((c) => c.key !== card.key);
      if (engaged.current && next?.preview) togglePlay(next.key, next.preview);
    },
    [pending, togglePlay, view.id],
  );

  const canBack = historyLen > 0 && (backs ?? 0) > 0 && Object.keys(exiting).length === 0;
  const backTitle = (backs ?? 0) > 0 ? `Take back your last answer (${backs ?? 0} left today)` : "No backs left today";
  /** Take back the last answer in this hand: the card comes back to the top. */
  const back = useCallback(() => {
    if (!canBack) return;
    const last = history.current.pop();
    if (!last) return;
    setHistoryLen(history.current.length);
    setBacks((b) => (b === null ? b : Math.max(0, b - 1)));
    setCards((cs) => cs.map((c) => (c.key === last.key ? { ...c, verdict: null, strong: false } : c)));
    queue.current = queue.current
      .then(async () => {
        const r = await post<{ left: number }>("/api/session/back", { id: view.id, key: last.key, unblock: last.blocked });
        setBacks(r.left);
      })
      .catch(() => {
        // The server said no (out of backs): put the answer back as it was.
        history.current.push(last);
        setHistoryLen(history.current.length);
        setBacks(0);
        setCards((cs) => cs.map((c) => (c.key === last.key ? { ...c, verdict: last.verdict, strong: last.strong } : c)));
      });
  }, [canBack, view.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "b" || e.key === "B" || e.key === "Backspace") {
        if ((e.target as HTMLElement)?.tagName !== "INPUT") back();
        return;
      }
      if (!active) return;
      if (e.key === "ArrowRight") decide(active, "yes", false, e.shiftKey);
      else if (e.key === "ArrowLeft") decide(active, "no", false, e.shiftKey);
      else if (e.key === "ArrowDown") decide(active, "known");
      else if (e.key === "ArrowUp") decide(active, "known_no");
      else if (e.key === "n" || e.key === "N") decide(active, "skip");
      else if (e.key === " ") {
        e.preventDefault();
        engaged.current = true;
        togglePlay(active.key, active.preview);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, back, decide, togglePlay]);

  const allDone = !active && Object.keys(exiting).length === 0;
  const dx = drag && active && drag.key === active.key ? drag.x - drag.startX : 0;
  const THRESH = 110; // drag this far to keep / toss
  const STRONG = 250; // drag this far for a Trophy / Toss far

  const finish = async () => {
    await queue.current;
    onReelIn();
  };
  const another = async () => {
    await queue.current; // make sure every answer is saved first
    onAnother();
  };

  return (
    <section className="table">
      {!allDone && (
        <div className="table-top paper">
          {view.collectionName ? `Fishing ${view.collectionName}: ` : ""}
          {(view.hand ?? 1) > 1 ? `round ${view.hand}, keep or toss` : view.collectionName ? "keep or toss" : "Keep or toss"}
          <small>
            {pending.length} {pending.length === 1 ? "card" : "cards"} left · drag right to keep, left to toss, farther for more
          </small>
        </div>
      )}

      <div className="hand">
        {idle
          .slice()
          .reverse()
          .map((c) => {
            const i = idle.indexOf(c);
            const n = idle.length;
            const mid = (n - 1) / 2;
            const off = i - mid;
            return (
              <article
                key={c.key}
                className={`card pcard idle ${cardIndex(cards.indexOf(c), c.key).red ? "red" : "black"}`}
                style={{ transform: `translateX(${off * 46}px) rotate(${off * 6}deg)`, zIndex: 10 + i }}
                aria-hidden="true"
              >
                <CardFace card={c} index={cards.indexOf(c)} playing={false} onPlay={() => {}} />
              </article>
            );
          })}
        {[...cards.filter((c) => exiting[c.key]), ...(active ? [active] : [])].map((c) => {
          const ex = exiting[c.key];
          const isActive = !ex;
          const style = isActive ? { transform: `translateX(${dx}px) rotate(${dx / 18}deg)` } : undefined;
          return (
            <article
              key={c.key}
              className={`card pcard ${cardIndex(cards.indexOf(c), c.key).red ? "red" : "black"} active ${drag && isActive ? "dragging" : ""} ${ex ? `exit-${ex}` : ""}`}
              style={style}
              onPointerDown={(e) => {
                if (!isActive || (e.target as HTMLElement).closest("button")) return;
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setDrag({ key: c.key, x: e.clientX, startX: e.clientX });
              }}
              onPointerMove={(e) => drag && isActive && setDrag({ ...drag, x: e.clientX })}
              onPointerUp={() => {
                if (!drag || !isActive) return;
                if (dx > STRONG) decide(c, "yes", false, true);
                else if (dx > THRESH) decide(c, "yes");
                else if (dx < -STRONG) decide(c, "no", false, true);
                else if (dx < -THRESH) decide(c, "no");
                else setDrag(null);
              }}
              onPointerCancel={() => setDrag(null)}
              aria-label={`${c.title} by ${c.artist}`}
            >
              <span className={`stamp keep ${dx > STRONG ? "strong" : ""}`} style={{ opacity: Math.max(0, Math.min(1, dx / THRESH)) }}>
                {dx > STRONG ? "TROPHY" : "KEEP"}
              </span>
              <span className={`stamp toss ${dx < -STRONG ? "strong" : ""}`} style={{ opacity: Math.max(0, Math.min(1, -dx / THRESH)) }}>
                {dx < -STRONG ? "TOSS FAR" : "TOSS"}
              </span>
              <CardFace
                card={c}
                index={cards.indexOf(c)}
                playing={playing === c.key}
                onPlay={() => {
                  engaged.current = true;
                  togglePlay(c.key, c.preview);
                }}
                onBlock={isActive ? () => decide(c, "no", true) : undefined}
              />
            </article>
          );
        })}
      </div>

      {active && (
        <div className="actions">
          <button className="act known" onClick={back} disabled={!canBack} title={backTitle}>
            Back{backs !== null ? ` (${backs})` : ""}
          </button>
          <button className="act small tossfar" onClick={() => decide(active, "no", false, true)} title="Strong no: counts double, artist pushed down next time">
            Toss far
          </button>
          <button className="act toss" onClick={() => decide(active, "no")}>
            Toss
          </button>
          <button className="act known" onClick={() => decide(active, "known_no")} title="You know it and don't like it">
            Already threw back
          </button>
          <button className="act known" onClick={() => decide(active, "skip")} title="Good song, wrong station: dropped from this cast only, not counted as a dislike (N)">
            Not for this
          </button>
          <button className="act known" onClick={() => decide(active, "known")} title="You know it and like it">
            Already caught
          </button>
          <button className="act keep" onClick={() => decide(active, "yes")}>
            Keep
          </button>
          <button className="act small trophy" onClick={() => decide(active, "yes", false, true)} title="Strong yes: counts double, artist boosted next time">
            Trophy
          </button>
        </div>
      )}

      {allDone && (
        <div className="reel-in paper">
          <h2>{cards.length === 0 ? (view.hand && view.hand > 1 ? "Fished out" : "No bites this time") : kept ? `${kept} in the creel` : "Nothing kept yet"}</h2>
          <p className="sub">
            {cards.length === 0
              ? view.hand && view.hand > 1
                ? "No more good matches in these waters. Reel in what you have, or recast."
                : "Nothing in these waters matched. Try different bait or a looser description."
              : "Reel in a full playlist now, or deal another hand. Every keep and toss so far sharpens the next one."}
          </p>
          <div className="btn-row" style={{ justifyContent: "center" }}>
            {(cards.length > 0 || (view.hand ?? 1) > 1) && (
              <button className="btn btn-primary" onClick={finish}>
                Reel it in
              </button>
            )}
            {cards.length > 0 && (
              <button className="btn btn-ghost" onClick={another}>
                Another round
              </button>
            )}
            {canBack && (
              <button className="btn btn-ghost" onClick={back} title={backTitle}>
                Back ({backs})
              </button>
            )}
            <button className="btn btn-ghost" onClick={onRecast}>
              Recast, same bait
            </button>
            <button className="btn btn-ghost" onClick={onChangeBait}>
              Tweak prompt
            </button>
          </div>
        </div>
      )}
      {!allDone && pending.length > 0 && (
        <div className="more-menu">
          <button className="btn btn-ghost small-btn" onClick={onChangeBait} title="Back to setup with this prompt and bait filled in">
            Tweak prompt
          </button>
          <button className="btn btn-ghost small-btn" onClick={finish}>
            Reel in now
          </button>
        </div>
      )}

      {splashes.map((s) => (
        <span key={s.id} className="splash" style={{ left: s.x, top: s.y }} />
      ))}

      <div className={`creel ${bump ? "bump" : ""}`} aria-label={`${kept} kept`}>
        <Creel />
        <span className="count">{kept}</span>
      </div>
    </section>
  );
}

function CardFace({ card, index, playing, onPlay, onBlock }: { card: Card; index: number; playing: boolean; onPlay: () => void; onBlock?: () => void }) {
  const idx = cardIndex(index, card.key);
  return (
    <>
      <Corners rank={idx.rank} suit={idx.suit} />
      <div className="art">
        {card.cover ? <img src={card.cover.replace("250x250", "500x500")} alt="" draggable={false} /> : null}
        {card.preview && (
          <button className="play" onClick={onPlay} aria-label={playing ? "Pause preview" : "Play preview"}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
        )}
      </div>
      <h2>{card.title}</h2>
      <p className="who">
        {card.artist}
        {card.year ? ` · ${card.year}` : ""}
      </p>
      {card.why.length > 0 && <p className="why">{card.why.join(" · ")}</p>}
      {onBlock && (
        <p style={{ margin: "auto 4px 0", textAlign: "right" }}>
          <button className="linklike" onClick={onBlock}>
            Never this artist
          </button>
        </p>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ the catch */

function Catch({
  view,
  playing,
  togglePlay,
  onReset,
  onRecast,
  onChangeBait,
  onRemove,
}: {
  view: View;
  playing: string | null;
  togglePlay: (k: string, u?: string | null) => void;
  onReset: () => void;
  onRecast: () => void;
  onChangeBait: () => void;
  onRemove: (key: string, verdict: "no" | "known") => void;
}) {
  const [copied, setCopied] = useState(false);
  const list = view.playlist;
  const saver = useRef<{ save: (keys: string[]) => Promise<void>; ready: boolean } | null>(null);
  const register = useCallback((save: (keys: string[]) => Promise<void>, ready: boolean) => {
    saver.current = { save, ready };
  }, []);
  const text = list.map((c) => `${c.artist} - ${c.title}`).join("\n");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  const downloadCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const csv = ["Title,Artist,Album,Year", ...list.map((c) => [esc(c.title), esc(c.artist), esc(c.album ?? ""), c.year ?? ""].join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "musicAlgo-catch.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="catch paper">
      <h1>Your catch{view.recast ? ` · recast ${view.recast}` : ""}</h1>
      <p className="sub" style={{ marginTop: 6 }}>
        {list.length} {list.length === 1 ? "song" : "songs"}{view.seeds.length ? `, baited with ${view.seeds.map((x) => x.title).join(", ")}` : ""}. Throw back anything that doesn&apos;t
        belong and the next-best song takes its place.
      </p>
      <ol className="catch-list">
        {list.map((c, i) => (
          <li key={c.key} className="catch-item">
            <span className="num">{i + 1}</span>
            {c.cover ? <img className="thumb" src={c.cover} alt="" /> : <div className="thumb" />}
            <div className="meta" style={{ minWidth: 0, flex: 1 }}>
              <div className="title-line">{c.title}</div>
              <div className="artist-line">
                {c.artist}
                {c.year ? ` · ${c.year}` : ""}
                {c.why.length ? ` · ${c.why[0]}` : ""}
              </div>
            </div>
            {c.verdict === "yes" && <span className={`kept ${c.strong ? "trophy" : ""}`}>{c.strong ? "TROPHY" : "KEPT"}</span>}
            {c.preview && (
              <button className="mini-play" onClick={() => togglePlay(c.key, c.preview)} aria-label={playing === c.key ? "Pause" : "Play preview"}>
                {playing === c.key ? <PauseIcon /> : <PlayIcon />}
              </button>
            )}
            <span className="icon-actions">
              <button className="icon-btn save" onClick={() => saver.current?.save([c.key])} title="Save to collection" aria-label={`Save ${c.title} to collection`}>
                <PlusIcon />
              </button>
              <button className="icon-btn cooler" onClick={() => onRemove(c.key, "known")} title="Have it: already in your cooler. Removes it and never suggests it again." aria-label={`Have it: ${c.title}`}>
                <CoolerIcon />
              </button>
              <button className="icon-btn throwback" onClick={() => onRemove(c.key, "no")} title="Throw back: removes it and counts as a toss" aria-label={`Throw back ${c.title}`}>
                <SplashIcon />
              </button>
            </span>
          </li>
        ))}
      </ol>
      <SaveToCollection sessionId={view.id} keys={list.map((c) => c.key)} defaultId={view.collectionId} register={register} />
      <p className="legend">
        <span className="legend-item">
          <span className="icon-btn save small">
            <PlusIcon />
          </span>
          save to collection
        </span>
        <span className="legend-item">
          <span className="icon-btn cooler small">
            <CoolerIcon />
          </span>
          have it
        </span>
        <span className="legend-item">
          <span className="icon-btn throwback small">
            <SplashIcon />
          </span>
          throw back
        </span>
      </p>
      <div className="btn-row">
        <button className="btn btn-primary" onClick={copy}>
          {copied ? "Copied" : "Copy for Apple Music"}
        </button>
        <a className="btn btn-ghost" href="https://www.tunemymusic.com/transfer/freetext-to-apple-music" target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>
          Open Tune My Music
        </a>
        <button className="btn btn-ghost" onClick={downloadCsv}>
          Download CSV
        </button>
      </div>
      <div className="btn-row" style={{ marginTop: 10 }}>
        <button className="btn btn-primary" onClick={onRecast}>
          Recast, same bait
        </button>
        <button className="btn btn-ghost" onClick={onChangeBait}>
          Tweak prompt
        </button>
        <button className="btn btn-ghost" onClick={onReset}>
          New cast
        </button>
      </div>
      <p className="howto">
        To get it into Apple Music: copy the list, open Tune My Music, paste it in, sign in to Apple Music, and it builds the playlist (free up to 500 songs).
      </p>
      <p className="howto" style={{ fontSize: 12, marginTop: 8 }}>
        Song data from Last.fm (powered by AudioScrobbler), MusicBrainz, Discogs and Deezer.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ icons */

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 4.5v15l12.5-7.5z" fill="currentColor" />
    </svg>
  );
}
function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}
/** A green fishing cooler with a white lid and handle. */
function CoolerIcon() {
  return (
    <svg viewBox="0 0 28 24" aria-hidden="true">
      <path d="M9 6.5 Q14 1.5 19 6.5" stroke="#2f7d45" strokeWidth="2" fill="none" strokeLinecap="round" />
      <rect x="3" y="6.5" width="22" height="5" rx="1.6" fill="#f4f1e6" stroke="#2f7d45" strokeWidth="1" />
      <rect x="4" y="11" width="20" height="10.5" rx="1.8" fill="#2f7d45" />
      <rect x="11.5" y="13.5" width="5" height="2.2" rx="1" fill="#f4f1e6" />
      <rect x="5" y="19" width="18" height="1.4" fill="#245f35" />
    </svg>
  );
}
/** A red splash. */
function SplashIcon() {
  return (
    <svg viewBox="0 0 28 24" aria-hidden="true">
      <path d="M14 3 C 15.6 7.6 18.5 9.3 17.6 13 C 16.9 15.6 11.1 15.6 10.4 13 C 9.5 9.3 12.4 7.6 14 3 Z" fill="#fff" />
      <path d="M6.5 8 C 7.6 10.2 9 11 8.5 12.6 C 8.1 13.8 5.5 13.8 5.1 12.6 C 4.7 11 5.6 10.2 6.5 8 Z" fill="#fff" />
      <path d="M21.5 8 C 22.4 10.2 23.3 11 22.9 12.6 C 22.5 13.8 19.9 13.8 19.5 12.6 C 19.1 11 20.6 10.2 21.5 8 Z" fill="#fff" />
      <path d="M3 19 Q 8 15.5 14 18.5 Q 20 15.5 25 19 Q 20 21.8 14 20.4 Q 8 21.8 3 19 Z" fill="#fff" />
    </svg>
  );
}
function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
      <rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
    </svg>
  );
}
function Creel() {
  // A woven fishing creel with a leather strap.
  return (
    <svg viewBox="0 0 100 90" aria-hidden="true">
      <path d="M18 30 Q 50 0 82 30" fill="none" stroke="#5a3a22" strokeWidth="5" strokeLinecap="round" />
      <path d="M12 34 H88 L82 84 Q 50 90 18 84 Z" fill="#c8a165" stroke="#7a5532" strokeWidth="2.5" />
      {[44, 54, 64, 74].map((y) => (
        <path key={y} d={`M${14 + (y - 34) * 0.12} ${y} H${86 - (y - 34) * 0.12}`} stroke="#8d6539" strokeWidth="2" opacity="0.7" />
      ))}
      {[24, 34, 44, 54, 64, 74].map((x) => (
        <path key={x} d={`M${x} 35 L${x + (x - 50) * 0.04} 84`} stroke="#9b7444" strokeWidth="1.6" opacity="0.55" />
      ))}
      <path d="M10 30 H90 L88 38 H12 Z" fill="#a97f47" stroke="#6e4b2b" strokeWidth="2" />
      <rect x="45" y="36" width="10" height="12" rx="2" fill="#5a3a22" />
    </svg>
  );
}
