/**
 * What this server may contact. Everything else is refused and counted, so that the answer to
 * "where does my data go?" is a short list that code enforces. See docs/data-boundary.md.
 */
type Env = Record<string, string | undefined>;

export const GITHUB_HOSTS = ["github.com", "api.github.com", "codeload.github.com", "raw.githubusercontent.com"] as const;
export const AI_HOSTS = ["api.anthropic.com"] as const;

/** An address that means this computer. Stand-in services in tests live here too. */
export function isThisComputer(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  return name === "localhost" || name === "::1" || /^127(\.\d{1,3}){3}$/.test(name);
}

/** The AI service may be contacted only when the operator has set it up. */
export const aiEnabled = (env: Env = process.env) => !!env.ANTHROPIC_API_KEY;

export function egressAllowed(host: string, env: Env = process.env): boolean {
  const name = host.toLowerCase();
  if (isThisComputer(name)) return true;
  if ((GITHUB_HOSTS as readonly string[]).includes(name)) return true;
  return aiEnabled(env) && (AI_HOSTS as readonly string[]).includes(name);
}

export class EgressBlocked extends Error {
  constructor(public readonly host: string) {
    super(`Blocked: ChangeLens may not send data to ${host}.`);
    this.name = "EgressBlocked";
  }
}

export interface EgressEvent {
  host: string;
  blocked: boolean;
}
export type EgressListener = (event: EgressEvent) => void;

const holder = globalThis as unknown as { changelensEgress?: { listeners: Set<EgressListener> } };

/** Reports a contact that did not go through `fetch`, such as a `git clone`. */
export function noteEgress(host: string, blocked = false): void {
  if (isThisComputer(host)) return;
  for (const listener of holder.changelensEgress?.listeners ?? []) {
    try {
      listener({ host: host.slice(0, 253).toLowerCase(), blocked });
    } catch {
      // Counting must never get in the way of the work.
    }
  }
}

/** Wraps `fetch` for the whole process, once. Later calls only add a listener. */
export function installEgressGuard(listener?: EgressListener, env: Env = process.env): void {
  if (holder.changelensEgress) {
    if (listener) holder.changelensEgress.listeners.add(listener);
    return;
  }
  holder.changelensEgress = { listeners: new Set(listener ? [listener] : []) };
  const original = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = URL.parse(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url && (url.protocol === "https:" || url.protocol === "http:")) {
      const host = url.hostname;
      if (!egressAllowed(host, env)) {
        noteEgress(host, true);
        return Promise.reject(new EgressBlocked(host));
      }
      noteEgress(host);
    }
    return original(input, init);
  }) as typeof fetch;
}
