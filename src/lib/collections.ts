/** Helpers for collections: picking bait, parsing imports, building export text. */
import type { CollectionSong } from "./store";
import { songKey } from "./tags";
import type { TrackRef } from "./types";

/** Up to 5 bait songs: the 2 newest additions plus random picks, so each cast explores a different corner. */
export function pickBait(songs: CollectionSong[], n = 5): TrackRef[] {
  if (songs.length === 0) return [];
  const newest = [...songs].sort((a, b) => (b.addedAt ?? "").localeCompare(a.addedAt ?? "")).slice(0, 2);
  const rest = songs.filter((x) => !newest.includes(x));
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [...newest, ...rest].slice(0, n).map((x) => ({
    key: x.songKey,
    artist: x.artist,
    title: x.title,
    album: x.album ?? undefined,
    year: x.year ?? undefined,
    cover: x.cover ?? null,
    deezerId: x.deezerId ?? undefined,
    artistDeezerId: x.artistDeezerId ?? undefined,
  }));
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === "," || c === ";" || c === "\t") {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/**
 * Reads a Tune My Music export (CSV with a header row) or a plain list ("Artist - Title" per line).
 * Returns artist/title pairs.
 */
export function parseImport(text: string): { artist: string; title: string }[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const titleCol = header.findIndex((h) => /^(track|track name|title|song|song name|name)$/.test(h) || /track name|song name/.test(h));
  const artistCol = header.findIndex((h) => /artist/.test(h));
  const out: { artist: string; title: string }[] = [];
  if (titleCol >= 0 && artistCol >= 0) {
    for (const l of lines.slice(1)) {
      const cols = splitCsvLine(l);
      const title = cols[titleCol];
      const artist = (cols[artistCol] ?? "").split(/,|;| & | feat\.? /i)[0].trim();
      if (title && artist) out.push({ artist, title });
    }
  } else {
    for (const l of lines) {
      const m = l.match(/^(.+?)\s+[-–—]\s+(.+)$/);
      if (m) out.push({ artist: m[1].trim(), title: m[2].trim() });
    }
  }
  const seen = new Set<string>();
  return out.filter((x) => {
    const k = songKey(x.artist, x.title);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** "Artist - Title" lines, the format Tune My Music's free-text import reads. */
export function exportText(songs: CollectionSong[]): string {
  return songs.map((x) => `${x.artist} - ${x.title}`).join("\n");
}
