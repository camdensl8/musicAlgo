import type { SparseVec } from "./types";

export function addTo(vec: SparseVec, key: string, w: number): void {
  if (!key || !Number.isFinite(w) || w === 0) return;
  vec[key] = (vec[key] ?? 0) + w;
}

export function merge(into: SparseVec, from: SparseVec, scale = 1): SparseVec {
  for (const [k, v] of Object.entries(from)) addTo(into, k, v * scale);
  return into;
}

export function norm(v: SparseVec): number {
  let s = 0;
  for (const x of Object.values(v)) s += x * x;
  return Math.sqrt(s);
}

export function isEmpty(v: SparseVec | undefined): boolean {
  if (!v) return true;
  for (const x of Object.values(v)) if (x !== 0) return false;
  return true;
}

/** Cosine similarity. Returns 0 when either side is empty. */
export function cosine(a: SparseVec, b: SparseVec): number {
  const na = norm(a);
  const nb = norm(b);
  if (na === 0 || nb === 0) return 0;
  const [small, big] = Object.keys(a).length <= Object.keys(b).length ? [a, b] : [b, a];
  let dot = 0;
  for (const [k, v] of Object.entries(small)) {
    const w = big[k];
    if (w !== undefined) dot += v * w;
  }
  return dot / (na * nb);
}

/** Only the positive part (used for gating, where negative feedback must not create matches). */
export function positive(v: SparseVec): SparseVec {
  const out: SparseVec = {};
  for (const [k, x] of Object.entries(v)) if (x > 0) out[k] = x;
  return out;
}

/** Keep the n largest weights (keeps vectors small). */
export function topN(v: SparseVec, n: number): SparseVec {
  return Object.fromEntries(
    Object.entries(v)
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
      .slice(0, n),
  );
}

/** Document frequency of each tag across a set of vectors. */
export function docFreq(vectors: SparseVec[]): Record<string, number> {
  const df: Record<string, number> = {};
  for (const v of vectors) for (const k of Object.keys(v)) df[k] = (df[k] ?? 0) + 1;
  return df;
}

/**
 * Rarity weighting: w_tag = w * (ln((N + 1) / (df + 1)) + 1).
 * Generic tags (on most songs) get ~1x, rare specific tags get up to ~ln(N)+1 x.
 */
export function applyIdf(v: SparseVec, df: Record<string, number>, n: number): SparseVec {
  const out: SparseVec = {};
  for (const [k, x] of Object.entries(v)) out[k] = x * (Math.log((n + 1) / ((df[k] ?? 0) + 1)) + 1);
  return out;
}

export function mean(vectors: SparseVec[]): SparseVec {
  const out: SparseVec = {};
  if (vectors.length === 0) return out;
  for (const v of vectors) merge(out, v, 1 / vectors.length);
  return out;
}

/** Scale a vector to unit length (so sources with many tags do not dominate). */
export function unit(v: SparseVec): SparseVec {
  const n = norm(v);
  if (n === 0) return {};
  const out: SparseVec = {};
  for (const [k, x] of Object.entries(v)) out[k] = x / n;
  return out;
}

export function clamp(x: number, lo = 0, hi = 1): number {
  return Math.min(hi, Math.max(lo, x));
}
