import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { createSession, deleteSession, findSession, type User } from "@changelens/db";
import { appConfigured } from "@changelens/worker/github";

export const SESSION_COOKIE = "cl_session";

export interface Viewer {
  user: User;
  token: string;
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const key = () => createHash("sha256").update(process.env.SESSION_SECRET!).digest();

export function seal(text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

export function unseal(value: string): string {
  const [iv, tag, data] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export async function getViewer(): Promise<Viewer | null> {
  if (!appConfigured()) return null;
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!value) return null;
  const found = await findSession(digest(value));
  if (!found) return null;
  try {
    return { user: found.user, token: unseal(found.session.token) };
  } catch {
    return null; // SESSION_SECRET changed
  }
}

export const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

export async function startSession(userId: string, token: string, expiresIn: number) {
  const value = randomBytes(32).toString("base64url");
  await createSession(digest(value), userId, seal(token), new Date(Date.now() + expiresIn * 1000));
  (await cookies()).set(SESSION_COOKIE, value, cookieOptions(expiresIn));
}

export async function endSession() {
  const jar = await cookies();
  const value = jar.get(SESSION_COOKIE)?.value;
  if (value) await deleteSession(digest(value));
  jar.delete(SESSION_COOKIE);
}
