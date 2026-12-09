import "server-only";
import { createHash } from "node:crypto";
import { countRecentWork } from "@changelens/db";
import { HttpError } from "./http";
import type { Viewer } from "./session";

const SIGNED_IN_PER_HOUR = 60;

/** Who is asking, as an opaque key. Proxy headers are trusted only behind a known proxy. */
function clientKey(request: Request, viewer: Viewer | null): string {
  const trusted = !!process.env.VERCEL || process.env.TRUST_PROXY === "1";
  const address = trusted
    ? (request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim())
    : null;
  const who = viewer ? `user:${viewer.user.id}` : `ip:${address ?? "direct"}`;
  // Keyed with something secret, so stored keys cannot be turned back into addresses.
  const secret = process.env.SESSION_SECRET || process.env.DATABASE_URL;
  return createHash("sha256").update(`${secret}:${who}`).digest("base64url").slice(0, 22);
}

export async function enforceLimit(request: Request, viewer: Viewer | null): Promise<string> {
  const key = clientKey(request, viewer);
  const limit = viewer ? SIGNED_IN_PER_HOUR : Number(process.env.ANON_ANALYSES_PER_HOUR) || 3;
  if ((await countRecentWork(key)) >= limit) {
    throw new HttpError(
      429,
      `The limit is ${limit} new analyses an hour. Repositories already analysed still open. Try again later.`,
    );
  }
  return key;
}

const aiCalls = new Map<string, number[]>();

/** AI calls cost money, so they are counted too. Per server process, which is enough as a backstop. */
export function enforceAiLimit(request: Request, viewer: Viewer | null): void {
  const key = clientKey(request, viewer);
  const now = Date.now();
  const recent = (aiCalls.get(key) ?? []).filter((at) => now - at < 3_600_000);
  if (recent.length >= (viewer ? 60 : 15)) {
    throw new HttpError(429, "That is the AI limit for this hour. Reports keep working without it.");
  }
  if (aiCalls.size > 10_000) aiCalls.clear();
  aiCalls.set(key, [...recent, now]);
}
