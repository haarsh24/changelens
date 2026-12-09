/** Runs before every request. The first line of defence for who may reach this server. */
import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, accessMode, checkAccessToken, hostAllowed } from "@/server/boundary";

// Reachable while locked, so that the password can be entered.
const UNLOCKED_PATHS = new Set(["/lock", "/api/lock"]);

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const refuse = (status: number, message: string) =>
    path.startsWith("/api/")
      ? NextResponse.json({ error: message }, { status })
      : new NextResponse(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

  switch (accessMode()) {
    case "this-computer":
      return hostAllowed(request.headers.get("host")) ? NextResponse.next() : refuse(403, "ChangeLens answers only on this computer (localhost).");
    case "unconfigured":
      return refuse(
        503,
        "Other computers can reach this server but no ACCESS_PASSWORD is set, so it answers nothing. Set ACCESS_PASSWORD (or ALLOW_OPEN_INSTANCE=1 for a public instance), then restart.",
      );
    case "password": {
      if (UNLOCKED_PATHS.has(path)) return NextResponse.next();
      const token = request.cookies.get(ACCESS_COOKIE)?.value;
      if (token && (await checkAccessToken(process.env.ACCESS_PASSWORD!, token))) return NextResponse.next();
      if (path.startsWith("/api/")) return refuse(401, "This server is locked. Open it in a browser and enter the password.");
      const lock = request.nextUrl.clone();
      lock.pathname = "/lock";
      lock.search = "";
      return NextResponse.redirect(lock);
    }
    default:
      return NextResponse.next();
  }
}

// Build output and the icon are public files, not data.
export const config = { matcher: ["/((?!_next/static|_next/image|icon.svg).*)"] };
