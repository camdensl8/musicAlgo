import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, passHash } from "./lib/auth";

export async function proxy(req: NextRequest) {
  const passcode = process.env.APP_PASSCODE;
  if (!passcode) return NextResponse.next();
  const cookie = req.cookies.get(AUTH_COOKIE)?.value;
  if (cookie && cookie === (await passHash(passcode))) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Locked" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  // Everything except the login page, its API, Next internals and static files.
  matcher: ["/((?!login|api/login|api/health|_next/static|_next/image|favicon.ico|scene/).*)"],
};
