"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface CollectionInfo {
  id: string;
  name: string;
  count: number;
  newCount: number;
}
interface CollectionSongView {
  songKey: string;
  artist: string;
  title: string;
  album?: string | null;
  year?: number | null;
  cover?: string | null;
  source?: string | null;
  addedAt?: string;
  exportedAt?: string | null;
}

async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("Locked");
  }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export function useCollections() {
  const [collections, setCollections] = useState<CollectionInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const d = await api<{ collections: CollectionInfo[] }>("/api/collections");
      setCollections(d.collections);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  const create = async (name: string) => {
    const d = await api<{ collection: CollectionInfo }>("/api/collections", { name });
    await refresh();
    return d.collection;
  };
  return { collections, error, refresh, create };
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
const fileSafe = (s: string) => s.replace(/[^\p{L}\p{N} _.-]+/gu, "").trim() || "collection";

/* ------------------------------------------------------------------ list of collections */

export function CollectionsList({ onOpen, onFish, onBack }: { onOpen: (id: string) => void; onFish: (id: string) => void; onBack: () => void }) {
  const { collections, error, create } = useCollections();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  return (
    <section className="panel paper">
      <h1>Your collections</h1>
      <p className="sub">Playlists that live here and feed their own stations. Fish one and every keep lands in it.</p>
      <form
        className="inline-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          try {
            const c = await create(name);
            setName("");
            onOpen(c.id);
          } catch (x) {
            setErr(x instanceof Error ? x.message : String(x));
          }
          setBusy(false);
        }}
      >
        <input className="input" placeholder="New collection name, like Crooners" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        <button className="btn btn-primary" disabled={!name.trim() || busy}>
          Create
        </button>
      </form>
      {(error || err) && <p className="error-text">{error || err}</p>}
      {collections.length === 0 ? (
        <p className="howto">No collections yet. Make one, then fill it from a catch or import an Apple Music playlist.</p>
      ) : (
        <ul className="catch-list">
          {collections.map((c) => (
            <li key={c.id} className="catch-item">
              <div className="meta" style={{ minWidth: 0, flex: 1, cursor: "pointer" }} onClick={() => onOpen(c.id)}>
                <div className="title-line">{c.name}</div>
                <div className="artist-line">
                  {c.count} songs{c.newCount ? ` · ${c.newCount} new since last download` : ""}
                </div>
              </div>
              <button className="btn btn-ghost small-btn" onClick={() => onOpen(c.id)}>
                Open
              </button>
              <button className="btn btn-primary small-btn" disabled={c.count === 0} onClick={() => onFish(c.id)}>
                Fish it
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="btn-row">
        <button className="btn btn-ghost" onClick={onBack}>
          Back
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ one collection */

export function CollectionDetail({ id, onFish, onBack }: { id: string; onFish: (id: string, prompt: string) => void; onBack: () => void }) {
  const [info, setInfo] = useState<CollectionInfo | null>(null);
  const [songs, setSongs] = useState<CollectionSongView[]>([]);
  const [prompt, setPrompt] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [paste, setPaste] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<{ collection: CollectionInfo; songs: CollectionSongView[] }>(`/api/collections/${id}`);
      setInfo(d.collection);
      setSongs(d.songs);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  const exportSongs = async (mode: "all" | "new") => {
    setErr(null);
    try {
      const d = await api<{ count: number; text: string }>(`/api/collections/${id}`, { action: "export", mode });
      if (d.count === 0) {
        setMsg("Nothing new since your last download.");
        return;
      }
      download(`${fileSafe(info?.name ?? "collection")}${mode === "new" ? " - new" : ""}.txt`, d.text);
      setMsg(
        mode === "new"
          ? `Downloaded ${d.count} new songs. In Tune My Music, paste or upload the file and send it to Apple Music. Then in Apple Music, select those songs and choose Add to Playlist to put them in your existing playlist.`
          : `Downloaded all ${d.count} songs. In Tune My Music, paste or upload the file and send it to Apple Music as a playlist.`,
      );
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const importText = async (text: string) => {
    setErr(null);
    try {
      const d = await api<{ found: number; added: number }>(`/api/collections/${id}`, { action: "import", text });
      setMsg(d.found ? `Imported ${d.added} songs (${d.found - d.added} were already here).` : "No songs found in that file.");
      setPaste("");
      setShowImport(false);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (key: string) => {
    setSongs((xs) => xs.filter((x) => x.songKey !== key));
    await api(`/api/collections/${id}`, { action: "remove", key }).catch(() => load());
    load();
  };

  const del = async () => {
    if (!window.confirm(`Delete the collection "${info?.name}"? Its songs and memory will be gone. This can't be undone.`)) return;
    await api(`/api/collections/${id}`, { action: "delete" });
    onBack();
  };

  return (
    <section className="catch paper">
      <h1>{info?.name ?? "Collection"}</h1>
      <p className="sub" style={{ marginTop: 6 }}>
        {info ? `${info.count} songs${info.newCount ? `, ${info.newCount} new since your last download` : ""}.` : "Loading..."}
      </p>

      <label className="field" htmlFor="col-prompt">
        The water <span>(optional, for this cast)</span>
      </label>
      <div className="inline-form">
        <input id="col-prompt" className="input" placeholder="late night, deep cuts" value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={500} />
        <button className="btn btn-primary" disabled={!info?.count} onClick={() => onFish(id, prompt)}>
          Fish this collection
        </button>
      </div>

      <div className="btn-row">
        <button className="btn btn-ghost" disabled={!info?.count} onClick={() => exportSongs("all")}>
          Download all ({info?.count ?? 0})
        </button>
        <button className="btn btn-ghost" disabled={!info?.newCount} onClick={() => exportSongs("new")}>
          Download new only ({info?.newCount ?? 0})
        </button>
        <button className="btn btn-ghost" onClick={() => setShowImport((v) => !v)}>
          Import from Apple Music
        </button>
      </div>
      {msg && <p className="howto">{msg}</p>}
      {err && <p className="error-text">{err}</p>}

      {showImport && (
        <div className="import-box">
          <p className="howto" style={{ marginTop: 0 }}>
            In{" "}
            <a href="https://www.tunemymusic.com/transfer/apple-music-to-file" target="_blank" rel="noreferrer">
              Tune My Music
            </a>
            , choose Apple Music as the source and Export to file, pick the playlist, and download the CSV or TXT. Then choose it here, or paste
            lines like &quot;Artist - Title&quot;.
          </p>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) await importText(await f.text());
              if (fileRef.current) fileRef.current.value = "";
            }}
          />
          <textarea className="input" style={{ marginTop: 10 }} placeholder={"Frank Sinatra - Summer Wind\nDean Martin - Sway"} value={paste} onChange={(e) => setPaste(e.target.value)} />
          <div className="btn-row" style={{ marginTop: 10 }}>
            <button className="btn btn-primary" disabled={!paste.trim()} onClick={() => importText(paste)}>
              Import pasted songs
            </button>
          </div>
        </div>
      )}

      <ol className="catch-list">
        {songs.map((c, i) => (
          <li key={c.songKey} className="catch-item">
            <span className="num">{i + 1}</span>
            {c.cover ? <img className="thumb" src={c.cover} alt="" /> : <div className="thumb" />}
            <div className="meta" style={{ minWidth: 0, flex: 1 }}>
              <div className="title-line">{c.title}</div>
              <div className="artist-line">
                {c.artist}
                {c.year ? ` · ${c.year}` : ""}
              </div>
            </div>
            {!c.exportedAt && <span className="kept">NEW</span>}
            <span className="row-actions">
              <button className="row-btn toss" onClick={() => remove(c.songKey)}>
                Remove
              </button>
            </span>
          </li>
        ))}
      </ol>
      <div className="btn-row">
        <button className="btn btn-ghost" onClick={onBack}>
          All collections
        </button>
        <button className="linklike" style={{ marginLeft: "auto" }} onClick={del}>
          Delete collection
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ save from a catch */

export function SaveToCollection({
  sessionId,
  keys,
  defaultId,
  register,
}: {
  sessionId: string;
  keys: string[];
  defaultId?: string | null;
  register: (save: (keys: string[]) => Promise<void>, ready: boolean) => void;
}) {
  const { collections, create, refresh } = useCollections();
  const [target, setTarget] = useState<string>(defaultId ?? "");
  const [newName, setNewName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!target && collections.length) setTarget(defaultId ?? collections[0].id);
  }, [collections, defaultId, target]);

  const resolveTarget = async (): Promise<string | null> => {
    if (target !== "__new") return target || null;
    if (!newName.trim()) {
      setMsg("Name the new collection first.");
      return null;
    }
    const c = await create(newName.trim());
    setTarget(c.id);
    setNewName("");
    return c.id;
  };

  const save = useCallback(
    async (which: string[]) => {
      const id = await resolveTarget();
      if (!id || which.length === 0) return;
      const d = await api<{ added: number }>(`/api/collections/${id}`, { action: "add", sessionId, keys: which });
      const name = collections.find((c) => c.id === id)?.name ?? "the collection";
      setMsg(d.added ? `Saved ${d.added} ${d.added === 1 ? "song" : "songs"} to ${name}.` : `Already in ${name}.`);
      refresh();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target, newName, collections, sessionId],
  );

  useEffect(() => register(save, Boolean(target)), [register, save, target]);

  return (
    <div className="save-bar">
      <span className="save-label">Save to</span>
      <select className="input select" value={target} onChange={(e) => setTarget(e.target.value)}>
        {collections.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value="__new">New collection...</option>
      </select>
      {target === "__new" && <input className="input" placeholder="Name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} />}
      <button className="btn btn-primary small-btn" onClick={() => save(keys)}>
        Save all
      </button>
      {msg && <span className="save-msg">{msg}</span>}
    </div>
  );
}
