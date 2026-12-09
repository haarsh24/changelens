import { NextResponse } from "next/server";
import { z } from "zod";
import { ACCESS_COOKIE, accessMode, makeAccessToken, passwordMatches } from "@/server/boundary";
import { HttpError, readBody, route } from "@/server/http";

export const dynamic = "force-dynamic";

const ATTEMPTS = 8;
const WINDOW_MS = 10 * 60_000;
const failures = new Map<string, number[]>();

/** Guessing is slowed per source. Per server process, which is enough for a shared password. */
function recordFailure(key: string, now: number) {
  if (failures.size > 5_000) failures.clear();
  failures.set(key, [...(failures.get(key) ?? []).filter((at) => now - at < WINDOW_MS), now]);
}

const sourceOf = (request: Request) =>
  request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "direct";

const secure = (request: Request) =>
  new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";

function requirePasswordMode() {
  if (accessMode() !== "password") throw new HttpError(404, "This server has no password.");
}

/** Enter the password: on success the browser gets a cookie that lasts 12 hours. */
export const POST = route(async (request) => {
  requirePasswordMode();
  const { password } = await readBody(request, z.object({ password: z.string().min(1).max(500) }));
  const key = sourceOf(request);
  const now = Date.now();
  if ((failures.get(key) ?? []).filter((at) => now - at < WINDOW_MS).length >= ATTEMPTS) {
    throw new HttpError(429, "Too many wrong passwords. Try again in ten minutes.");
  }
  if (!(await passwordMatches(password, process.env.ACCESS_PASSWORD!))) {
    recordFailure(key, now);
    throw new HttpError(401, "That is not the password.");
  }
  failures.delete(key);
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(ACCESS_COOKIE, await makeAccessToken(process.env.ACCESS_PASSWORD!), {
    httpOnly: true,
    sameSite: "lax",
    secure: secure(request),
    path: "/",
    maxAge: 12 * 3600,
  });
  return response;
});

/** Lock again on this browser. */
export const DELETE = route(async () => {
  requirePasswordMode();
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.delete(ACCESS_COOKIE);
  return response;
});
