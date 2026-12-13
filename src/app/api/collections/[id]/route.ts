import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";
import { exportText, parseImport } from "@/lib/collections";
import type { CollectionSong } from "@/lib/store";
import { collectionSongFrom } from "@/lib/pipeline";
import { songKey } from "@/lib/tags";

type Ctx = { params: Promise<{ id: string }> };

/** The collection and its songs. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { store } = deps();
    const collection = await store.getCollection(id);
    if (!collection) return fail(new Error("Collection not found"), 404);
    const songs = (await store.collectionSongs(id)).map(({ features: _f, ...rest }) => rest); // vectors stay on the server
    return NextResponse.json({ collection, songs });
  } catch (e) {
    return fail(e);
  }
}

/**
 * Actions on one collection:
 *   { action: "add", sessionId, keys }      add songs from a cast (keeps their analysis)
 *   { action: "remove", key }               take a song out
 *   { action: "import", text }              Tune My Music CSV/TXT export or "Artist - Title" lines
 *   { action: "export", mode: "all"|"new" } text for Tune My Music; marks those songs as sent
 *   { action: "rename", name } | { action: "delete" }
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const body = (await req.json()) as Record<string, unknown>;
    const { store } = deps();
    const collection = await store.getCollection(id);
    if (!collection) return fail(new Error("Collection not found"), 404);

    switch (body.action) {
      case "add": {
        const session = await store.getSession(String(body.sessionId ?? ""));
        if (!session) return fail(new Error("Session not found"), 404);
        const keys = (body.keys as string[] | undefined) ?? [];
        const songs = keys.map((k) => session.enriched[k]).filter(Boolean).map((t) => collectionSongFrom(t, "catch"));
        const added = await store.addCollectionSongs(id, songs);
        for (const t of songs) await store.addKnown(t.songKey, t.artist, t.title);
        return NextResponse.json({ added });
      }
      case "remove":
        await store.removeCollectionSong(id, String(body.key ?? ""));
        return NextResponse.json({ ok: true });
      case "import": {
        const pairs = parseImport(String(body.text ?? "")).slice(0, 5000);
        const songs: CollectionSong[] = pairs.map((p) => ({ songKey: songKey(p.artist, p.title), artist: p.artist, title: p.title, source: "import" }));
        const added = await store.addCollectionSongs(id, songs);
        for (const t of songs) await store.addKnown(t.songKey, t.artist, t.title);
        return NextResponse.json({ found: pairs.length, added });
      }
      case "export": {
        const all = await store.collectionSongs(id);
        const chosen = body.mode === "new" ? all.filter((x) => !x.exportedAt) : all;
        const ordered = [...chosen].sort((a, b) => (a.addedAt ?? "").localeCompare(b.addedAt ?? ""));
        await store.markExported(id, ordered.map((x) => x.songKey));
        return NextResponse.json({ count: ordered.length, text: exportText(ordered) });
      }
      case "rename": {
        const name = String(body.name ?? "").trim().slice(0, 80);
        if (!name) return fail(new Error("Give the collection a name"), 400);
        await store.renameCollection(id, name);
        return NextResponse.json({ ok: true });
      }
      case "delete":
        await store.deleteCollection(id);
        return NextResponse.json({ ok: true });
      default:
        return fail(new Error("Unknown action"), 400);
    }
  } catch (e) {
    return fail(e);
  }
}
