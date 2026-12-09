/**
 * Git for hostile repositories: argument arrays only, no hooks, no symlinks, no submodules,
 * no LFS, no user or system configuration, no stored credentials.
 */
import { execFile } from "node:child_process";
import { lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { egressAllowed, EgressBlocked, isSafeRef, isSafeSubfolder, LIMITS, noteEgress } from "@changelens/shared";
import { NOT_FOUND, UserError } from "./errors";

const run = promisify(execFile);

export interface Remote {
  url: string;
  /** Short-lived installation token for a private repository. */
  token?: string;
  /** Only tests set this, to clone from a folder on this machine. */
  allowLocal?: boolean;
}

export const githubRemote = (owner: string, repo: string, token?: string): Remote => ({
  url: `https://github.com/${owner}/${repo}.git`,
  token,
});

/**
 * `git` is its own program, so the fetch guard cannot see it. The commands that talk to the
 * remote are checked against the same allow-list and counted here instead.
 */
export function guardRemote(remote: Remote, args: string[]): void {
  if (!args.includes("ls-remote") && !args.includes("fetch")) return;
  const host = URL.parse(remote.url)?.hostname;
  // No host means a folder on this machine, which only tests use.
  if (!host) return;
  if (!egressAllowed(host)) {
    noteEgress(host, true);
    throw new EgressBlocked(host);
  }
  noteEgress(host);
}

async function git(remote: Remote, args: string[], timeout = 120_000): Promise<string> {
  guardRemote(remote, args);
  const config = [
    "-c", "core.hooksPath=/dev/null",
    "-c", "core.symlinks=false",
    "-c", "core.fsmonitor=false",
    // Without this, a stored password on this machine could open someone's private repository.
    "-c", "credential.helper=",
    "-c", "protocol.allow=never",
    "-c", "protocol.https.allow=always",
    ...(remote.allowLocal ? ["-c", "protocol.file.allow=always"] : []),
    "-c", "submodule.recurse=false",
    "-c", "filter.lfs.smudge=",
    "-c", "filter.lfs.process=",
    "-c", "filter.lfs.required=false",
  ];
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    NODE_ENV: process.env.NODE_ENV,
    HOME: tmpdir(),
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_LFS_SKIP_SMUDGE: "1",
  };
  if (remote.token) {
    // Passed through the environment so it is never in the process list or written to the checkout.
    env.GIT_CONFIG_COUNT = "1";
    env.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader";
    env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${remote.token}`).toString("base64")}`;
  }
  try {
    const { stdout } = await run("git", [...config, ...args], { env, timeout, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const failure = error as Error & { stderr?: string; killed?: boolean };
    const stderr = failure.stderr ?? "";
    if (failure.killed) throw new UserError("Cloning took too long. Try a subfolder or a smaller repository.");
    if (/could not read Username|Authentication failed|Repository not found|not found/i.test(stderr)) {
      throw new UserError(NOT_FOUND);
    }
    if (/couldn't find remote ref|not our ref/i.test(stderr)) throw new UserError("That branch or commit does not exist.");
    if (/Could not resolve host|unable to access/i.test(stderr)) {
      throw new UserError("GitHub could not be reached. Try again in a minute.");
    }
    throw new Error(`git ${args[0]} failed: ${stderr.slice(0, 500)}`);
  }
}

export async function resolveRef(remote: Remote, ref?: string | null): Promise<{ sha: string; branch: string | null }> {
  if (ref && !isSafeRef(ref)) throw new UserError("That branch name is not allowed.");
  if (ref && /^[0-9a-f]{40}$/i.test(ref)) return { sha: ref.toLowerCase(), branch: null };

  if (!ref) {
    const out = await git(remote, ["ls-remote", "--symref", "--", remote.url, "HEAD"], 60_000);
    const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(out)?.[1] ?? null;
    const sha = /^([0-9a-f]{40})\s+HEAD$/m.exec(out)?.[1];
    if (!sha) throw new UserError("This repository has no commits.");
    return { sha, branch };
  }
  const out = await git(
    remote,
    ["ls-remote", "--", remote.url, `refs/heads/${ref}`, `refs/tags/${ref}`, `refs/tags/${ref}^{}`],
    60_000,
  );
  const lines = out.trim().split("\n").filter(Boolean).map((l) => l.split(/\s+/));
  const found =
    lines.find(([, name]) => name === `refs/heads/${ref}`) ??
    lines.find(([, name]) => name.endsWith("^{}")) ??
    lines[0];
  if (!found) throw new UserError("That branch or tag does not exist.");
  return { sha: found[0], branch: ref };
}

async function folderBytes(dir: string, limit: number): Promise<number> {
  let total = 0;
  const queue = [dir];
  while (queue.length && total <= limit) {
    const current = queue.pop()!;
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) queue.push(path);
      else total += (await lstat(path)).size;
    }
  }
  return total;
}

/** Checks a commit out into a temporary folder, runs `work`, and always deletes the folder. */
export async function withCheckout<T>(
  remote: Remote,
  rev: string,
  options: { subfolder?: string },
  work: (dir: string) => Promise<T>,
): Promise<T> {
  if (!isSafeRef(rev)) throw new UserError("That branch or commit is not allowed.");
  if (options.subfolder && !isSafeSubfolder(options.subfolder)) throw new UserError("That subfolder path is not allowed.");
  const dir = await mkdtemp(join(tmpdir(), "changelens-"));
  try {
    await git(remote, ["init", "--quiet", dir]);
    await git(remote, ["-C", dir, "remote", "add", "origin", remote.url]);
    // Only the subfolder (and the config files above it) is downloaded when one is chosen.
    if (options.subfolder) await git(remote, ["-C", dir, "sparse-checkout", "set", "--cone", "--", options.subfolder]);
    await git(
      remote,
      ["-C", dir, "fetch", "--quiet", "--filter=blob:none", "--no-tags", "--depth=500", "--no-recurse-submodules", "origin", rev],
      LIMITS.jobTimeoutMs,
    );
    await git(remote, ["-C", dir, "checkout", "--quiet", "--detach", "FETCH_HEAD"], LIMITS.jobTimeoutMs);
    if ((await folderBytes(dir, LIMITS.maxRepoBytes)) > LIMITS.maxRepoBytes) {
      throw new UserError("This repo is over the 500 MB limit. Choose a subfolder to analyse.");
    }
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
