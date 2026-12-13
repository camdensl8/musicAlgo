import { NextResponse } from "next/server";
import { fakeSources } from "./demo-fixtures";
import { liveSources } from "./sources";
import { getStore } from "./store";

export function deps() {
  const store = getStore();
  return { store, sources: process.env.DEMO_MODE === "1" ? fakeSources() : liveSources(store) };
}

export function fail(e: unknown, status = 500) {
  const message = e instanceof Error ? e.message : String(e);
  return NextResponse.json({ error: message }, { status });
}

export function missingKeys(): string[] {
  const missing: string[] = [];
  if (process.env.DEMO_MODE === "1") return missing;
  if (!process.env.LASTFM_API_KEY) missing.push("LASTFM_API_KEY");
  if (!process.env.CONTACT_EMAIL) missing.push("CONTACT_EMAIL");
  return missing;
}
