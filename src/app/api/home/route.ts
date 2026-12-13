import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Everything the home page shows. Each part fails on its own so one problem doesn't blank the page. */
export async function GET() {
  try {
    const { store } = deps();
    const [recent, collections, blocked, feedback] = await Promise.allSettled([
      store.recentSessions(8),
      store.listCollections(),
      store.listBlocked(),
      store.allFeedback(),
    ]);

    let stats = { kept: 0, trophies: 0, tossed: 0, tossedFar: 0, known: 0 };
    let trophies: { artist: string; title: string }[] = [];
    if (feedback.status === "fulfilled") {
      for (const f of feedback.value) {
        const strong = f.features?.strength === 2;
        if (f.verdict === "yes") {
          stats.kept++;
          if (strong) stats.trophies++;
        } else if (f.verdict === "no") {
          stats.tossed++;
          if (strong) stats.tossedFar++;
        } else stats.known++;
      }
      const seen = new Set<string>();
      trophies = feedback.value
        .filter((f) => f.verdict === "yes" && f.features?.strength === 2)
        .reverse()
        .filter((f) => (seen.has(f.songKey) ? false : (seen.add(f.songKey), true)))
        .slice(0, 7)
        .map((f) => ({ artist: f.artist, title: f.title }));
    } else stats = { ...stats };

    const why = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : null);
    return NextResponse.json({
      recent: recent.status === "fulfilled" ? recent.value : [],
      collections: collections.status === "fulfilled" ? collections.value : [],
      collectionsError: why(collections),
      blocked: blocked.status === "fulfilled" ? blocked.value : [],
      stats,
      trophies,
    });
  } catch (e) {
    return fail(e);
  }
}
