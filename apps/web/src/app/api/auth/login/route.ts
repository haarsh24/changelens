import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { appConfigured, authorizeUrl } from "@changelens/worker/github";
import { notFound, route } from "@/server/http";
import { cookieOptions } from "@/server/session";

export const GET = route(async (request) => {
  if (!appConfigured()) throw notFound();
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set("cl_state", state, cookieOptions(600));
  const origin = process.env.APP_URL || new URL(request.url).origin;
  return NextResponse.redirect(authorizeUrl(state, `${origin}/api/auth/callback`));
});
