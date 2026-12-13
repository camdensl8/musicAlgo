import { NextResponse } from "next/server";
import { deps, fail } from "@/lib/api";

export async function GET() {
  try {
    return NextResponse.json({ collections: await deps().store.listCollections() });
  } catch (e) {
    return fail(e);
  }
}

/** Create a collection: { name } */
export async function POST(req: Request) {
  try {
    const { name } = (await req.json()) as { name?: string };
    const clean = (name ?? "").trim().slice(0, 80);
    if (!clean) return fail(new Error("Give the collection a name"), 400);
    return NextResponse.json({ collection: await deps().store.createCollection(clean) });
  } catch (e) {
    return fail(e);
  }
}
