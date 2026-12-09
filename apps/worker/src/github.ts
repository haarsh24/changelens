/** The few GitHub calls ChangeLens makes. Used by the worker and the web app, server side only. */
import { createSign } from "node:crypto";
import { UserError } from "./errors";

export { UserError };

const api = () => process.env.GITHUB_API_URL || "https://api.github.com";
const web = () => process.env.GITHUB_WEB_URL || "https://github.com";
const raw = () => process.env.GITHUB_RAW_URL || "https://raw.githubusercontent.com";

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

async function call(path: string, options: { token?: string; accept?: string; method?: string; body?: unknown } = {}) {
  return fetch(`${api()}${path}`, {
    method: options.method ?? "GET",
    headers: {
      Accept: options.accept ?? "application/vnd.github+json",
      "User-Agent": "ChangeLens",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
}

async function json<T>(path: string, options: Parameters<typeof call>[1] = {}): Promise<T> {
  const response = await call(path, options);
  if (response.ok) return (await response.json()) as T;
  if (response.status === 404) throw new UserError("GitHub could not find that repository or pull request.");
  if (response.status === 403 || response.status === 429) {
    throw new UserError("GitHub's request limit was reached. Try again later.");
  }
  throw new Error(`GitHub request ${path} failed with ${response.status}.`);
}

/** An optional server token only raises rate limits. It must never widen what a visitor can see. */
const serverToken = () => process.env.GITHUB_TOKEN || undefined;

export async function getRepoInfo(owner: string, repo: string, token = serverToken()) {
  return json<{ private: boolean; default_branch: string }>(`/repos/${owner}/${repo}`, { token });
}

/**
 * Whether a visitor with no account can see this repository. A private repository and one that does not exist
 * look the same on purpose, so that asking cannot confirm a private repository's name. "unknown" means GitHub
 * could not say (a request limit, no network): that never stops anyone, the analysis decides.
 */
export async function publicRepoStatus(owner: string, repo: string): Promise<"public" | "missing" | "unknown"> {
  try {
    const response = await call(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, { token: serverToken() });
    if (response.ok) return ((await response.json()) as { private?: boolean }).private ? "missing" : "public";
    return response.status === 404 ? "missing" : "unknown";
  } catch {
    return "unknown";
  }
}

export async function requirePublic(owner: string, repo: string) {
  const info = await getRepoInfo(owner, repo);
  if (info.private) throw new UserError("GitHub could not find that repository or pull request.");
}

export interface PullRequest {
  title: string;
  url: string;
  baseRef: string;
  baseSha: string;
  headSha: string;
  mergeBaseSha: string;
  files: string[];
}

export async function getPullRequest(owner: string, repo: string, number: number, token?: string): Promise<PullRequest> {
  const auth = token ?? serverToken();
  const base = `/repos/${owner}/${repo}`;
  const pr = await json<{ title: string; html_url: string; base: { ref: string; sha: string }; head: { sha: string } }>(
    `${base}/pulls/${number}`,
    { token: auth },
  );
  const compare = await json<{ merge_base_commit: { sha: string } }>(
    `${base}/compare/${pr.base.sha}...${pr.head.sha}?per_page=1`,
    { token: auth },
  );
  const files: string[] = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await json<{ filename: string; previous_filename?: string }[]>(
      `${base}/pulls/${number}/files?per_page=100&page=${page}`,
      { token: auth },
    );
    for (const file of batch) {
      files.push(file.filename);
      if (file.previous_filename) files.push(file.previous_filename);
    }
    if (batch.length < 100) break;
    if (page === 10) throw new UserError("This pull request changes more than 1,000 files, which is too many to check.");
  }
  return {
    title: pr.title,
    url: pr.html_url,
    baseRef: pr.base.ref,
    baseSha: pr.base.sha,
    headSha: pr.head.sha,
    mergeBaseSha: compare.merge_base_commit.sha,
    files,
  };
}

/** Source is fetched when it is shown, at the analysed commit, and never stored. */
export async function getFileContent(owner: string, repo: string, sha: string, path: string, token?: string) {
  const response = token
    ? await call(`/repos/${owner}/${repo}/contents/${encodePath(path)}?ref=${sha}`, {
        token,
        accept: "application/vnd.github.raw+json",
      })
    : await fetch(`${raw()}/${owner}/${repo}/${sha}/${encodePath(path)}`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return null;
  const text = await response.text();
  return text.length > 1_500_000 ? null : text;
}

export const permalink = (owner: string, repo: string, sha: string, path: string, line?: number | null) =>
  `https://github.com/${owner}/${repo}/blob/${sha}/${encodePath(path)}${line ? `#L${line}` : ""}`;

// ---- GitHub App: private repositories and sign-in ----

/** Enough to read repositories. The worker needs no more than this. */
const hasAppKey = () => !!(process.env.GITHUB_APP_ID && process.env.GITHUB_APP_PRIVATE_KEY);

/** Everything sign-in needs, so only the web app has to pass this. */
export const appConfigured = () =>
  !!(
    hasAppKey() &&
    process.env.GITHUB_APP_CLIENT_ID &&
    process.env.GITHUB_APP_CLIENT_SECRET &&
    (process.env.SESSION_SECRET?.length ?? 0) >= 32
  );

function appJwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iat: now - 60,
    exp: now + 540,
    iss: process.env.GITHUB_APP_ID,
  })}`;
  const key = process.env.GITHUB_APP_PRIVATE_KEY!.replace(/\\n/g, "\n");
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(key).toString("base64url")}`;
}

/** A read-only token for one repository, valid for an hour. Null when the app is not installed on it. */
export async function installationToken(owner: string, repo: string) {
  if (!hasAppKey()) return null;
  const jwt = appJwt();
  const found = await call(`/repos/${owner}/${repo}/installation`, { token: jwt });
  if (!found.ok) return null;
  const installation = (await found.json()) as { id: number; account: { login: string } };
  const created = await json<{ token: string }>(`/app/installations/${installation.id}/access_tokens`, {
    token: jwt,
    method: "POST",
    body: { repositories: [repo], permissions: { contents: "read", metadata: "read", pull_requests: "read" } },
  });
  return { token: created.token, installationId: installation.id, account: installation.account.login };
}

/** Asks GitHub, as this user, whether they can see the repository right now. */
export async function userCanAccess(owner: string, repo: string, userToken: string): Promise<boolean> {
  const response = await call(`/repos/${owner}/${repo}`, { token: userToken });
  return response.ok;
}

export function authorizeUrl(state: string, redirectUri: string) {
  const query = new URLSearchParams({ client_id: process.env.GITHUB_APP_CLIENT_ID!, state, redirect_uri: redirectUri });
  return `${web()}/login/oauth/authorize?${query}`;
}

export async function exchangeCode(code: string): Promise<{ token: string; expiresIn: number }> {
  const response = await fetch(`${web()}/login/oauth/access_token`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "ChangeLens" },
    body: JSON.stringify({
      client_id: process.env.GITHUB_APP_CLIENT_ID,
      client_secret: process.env.GITHUB_APP_CLIENT_SECRET,
      code,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new UserError("GitHub sign-in did not complete. Try again.");
  return { token: body.access_token, expiresIn: body.expires_in ?? 8 * 3600 };
}

export const getViewer = (token: string) => json<{ id: number; login: string }>("/user", { token });
