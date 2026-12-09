/**
 * Who may reach this server. Plain functions with no framework imports, so the rules can be
 * tested without starting anything. See docs/data-boundary.md.
 */
type Env = Record<string, string | undefined>;

export const ACCESS_COOKIE = "cl_access";
const ACCESS_HOURS = 12;

/**
 * this-computer: only this computer can reach it (the default)
 * password:      reachable from elsewhere, and everything needs ACCESS_PASSWORD
 * open:          reachable from elsewhere with no password, because the operator said so
 * unconfigured:  reachable from elsewhere with no password and no say-so, so it answers nothing
 */
export type Access = "this-computer" | "password" | "open" | "unconfigured";

/** Other computers can reach this server: on Vercel, or started with a HOST that is not this computer. */
export const exposed = (env: Env = process.env) => !!env.VERCEL || env.CHANGELENS_EXPOSED === "1";

export function accessMode(env: Env = process.env): Access {
  if (!exposed(env)) return "this-computer";
  if (env.ACCESS_PASSWORD) return "password";
  return env.ALLOW_OPEN_INSTANCE === "1" ? "open" : "unconfigured";
}

const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True for an address that means this computer. */
export function isLoopbackHost(host: string): boolean {
  const name = host.toLowerCase();
  return LOOPBACK_NAMES.has(name) || name === "::1" || /^127(\.\d{1,3}){3}$/.test(name);
}

/**
 * A page on another site can be made to resolve its own name to 127.0.0.1 and then talk to a
 * local server. Its requests still carry that other name in Host, so a server that answers only
 * to names for this computer is out of its reach.
 */
export function hostAllowed(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  const name = hostHeader.startsWith("[") ? hostHeader.slice(0, hostHeader.indexOf("]") + 1) : hostHeader.split(":")[0];
  return isLoopbackHost(name);
}

const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("hex");

const hmacKey = (password: string, usage: KeyUsage) =>
  crypto.subtle.importKey("raw", encoder.encode(password), { name: "HMAC", hash: "SHA-256" }, false, [usage]);

/** A cookie value that proves the password was entered, and stops working at its expiry or when the password changes. */
export async function makeAccessToken(password: string, now = Date.now()): Promise<string> {
  const expires = now + ACCESS_HOURS * 3_600_000;
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(password, "sign"), encoder.encode(`access:${expires}`));
  return `${expires}.${hex(signature)}`;
}

export async function checkAccessToken(password: string, token: string, now = Date.now()): Promise<boolean> {
  const [expires, signature, ...rest] = token.split(".");
  if (rest.length || !/^\d{1,15}$/.test(expires ?? "") || !/^[0-9a-f]{64}$/.test(signature ?? "")) return false;
  if (Number(expires) < now) return false;
  // verify() compares in constant time.
  return crypto.subtle.verify(
    "HMAC",
    await hmacKey(password, "verify"),
    Buffer.from(signature, "hex"),
    encoder.encode(`access:${expires}`),
  );
}

/** Compares two passwords without revealing, through timing, how much of one matched. */
export async function passwordMatches(given: string, expected: string): Promise<boolean> {
  const key = await hmacKey("changelens-compare", "sign");
  const [a, b] = await Promise.all([given, expected].map(async (v) => new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(v)))));
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}
