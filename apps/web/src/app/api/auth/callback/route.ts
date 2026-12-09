import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { upsertUser } from "@changelens/db";
import { appConfigured, exchangeCode, getViewer } from "@changelens/worker/github";
import { HttpError, notFound, route } from "@/server/http";
import { startSession } from "@/server/session";

export const GET = route(async (request) => {
  if (!appConfigured()) throw notFound();
  const url = new URL(request.url);
  const jar = await cookies();
  const expected = jar.get("cl_state")?.value;
  jar.delete("cl_state");
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) {
    throw new HttpError(400, "GitHub sign-in did not complete. Try again.");
  }
  const { token, expiresIn } = await exchangeCode(code);
  const profile = await getViewer(token);
  const user = await upsertUser(profile.id, profile.login);
  await startSession(user.id, token, expiresIn);
  return NextResponse.redirect(new URL("/repos", process.env.APP_URL || url.origin));
});
