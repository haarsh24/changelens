/**
 * For serverless hosts such as Vercel: no git and no long-running process. The code arrives as
 * GitHub's archive of one commit, and only what the analyzer reads is written to disk.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import { extract } from "tar-stream";
import { analyzeDirectory, isManifestPath, isReadPath, ScanError } from "@changelens/analyzer";
import { isSafeRef, isSafeSubfolder, LIMITS } from "@changelens/shared";
import { NOT_FOUND, UserError } from "./errors";
import { privateToken, type CodeSource } from "./source";

const MB = 1024 * 1024;

export const SERVERLESS_LIMITS = {
  maxSourceFiles: 2000,
  /** For one whole job. The platform stops the function at 300 s. */
  timeoutMs: 270_000,
  maxDownloadBytes: 150 * MB,
  maxUnpackedBytes: 1024 * MB,
  maxWrittenBytes: 200 * MB,
  maxEntries: 50_000,
};

const web = () => process.env.GITHUB_WEB_URL || "https://github.com";
const codeload = () => process.env.GITHUB_CODELOAD_URL || "https://codeload.github.com";
const api = () => process.env.GITHUB_API_URL || "https://api.github.com";

const tooLarge = () => new UserError("This repository is too large for this server. Choose a subfolder to analyse.");
const tooSlow = () => new UserError("This took longer than the server allows. Choose a subfolder to analyse.");

async function request(url: string, headers: Record<string, string>, timeoutMs: number, missing: string) {
  let response: Response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new UserError("GitHub could not be reached. Try again in a minute.");
  }
  if (response.ok) return response;
  if (response.status === 401 || response.status === 404) throw new UserError(missing);
  if (response.status === 403 || response.status === 429) {
    throw new UserError("GitHub's request limit was reached. Try again later.");
  }
  throw new Error(`GitHub download failed with ${response.status}.`);
}

/** The branch and tag list that `git ls-remote` reads, in git's length-prefixed line format. */
export function parseRefs(data: Buffer): { refs: Map<string, string>; branch: string | null } {
  const refs = new Map<string, string>();
  let branch: string | null = null;
  for (let at = 0; at + 4 <= data.length; ) {
    const length = parseInt(data.toString("ascii", at, at + 4), 16);
    if (Number.isNaN(length)) break;
    if (length < 4) {
      at += 4;
      continue;
    }
    const [line, capabilities] = data.toString("utf8", at + 4, at + length).replace(/\n$/, "").split("\0");
    at += length;
    branch ??= /(?:^| )symref=HEAD:refs\/heads\/(\S+)/.exec(capabilities ?? "")?.[1] ?? null;
    const ref = /^([0-9a-f]{40}) (\S+)$/.exec(line);
    if (ref) refs.set(ref[2], ref[1]);
  }
  return { refs, branch };
}

/** The path inside the repository, or null for anything that could leave the folder. */
export function safePath(name: string): string | null {
  // The first part is the archive's own top folder.
  const parts = name.split("/").slice(1);
  if (name.startsWith("/") || !parts.length) return null;
  const unsafe = (p: string) => !p || p === "." || p === ".." || p.toLowerCase() === ".git" || /[\\\0]/.test(p);
  return parts.some(unsafe) ? null : parts.join("/");
}

function wanted(path: string, subfolder: string): boolean {
  if (!subfolder || path.startsWith(`${subfolder}/`)) return true;
  // Config files above the subfolder still matter: path aliases and dependencies live there.
  const folder = posix.dirname(path);
  return isManifestPath(path) && (folder === "." || subfolder.startsWith(`${folder}/`));
}

const capBytes = (max: number) => {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      total += chunk.length;
      done(total > max ? tooLarge() : null, chunk);
    },
  });
};

/** Writes a gzipped repository archive into `dir`. Links and special files are never created. */
export async function unpack(archive: Readable, dir: string, subfolder = "", limits = SERVERLESS_LIMITS) {
  const entries = extract();
  const feeding = pipeline(
    archive,
    capBytes(limits.maxDownloadBytes),
    createGunzip(),
    capBytes(limits.maxUnpackedBytes),
    entries,
  );
  // A failure also ends the loop below, which reports it.
  feeding.catch(() => {});

  let files = 0;
  let written = 0;
  for await (const entry of entries) {
    const path = safePath(entry.header.name);
    if (entry.header.type !== "file" || !path || !wanted(path, subfolder)) {
      entry.resume();
      continue;
    }
    if (++files > limits.maxEntries) throw tooLarge();

    // One byte over the limit is enough for the scanner to see that a file is too big.
    const keep = isReadPath(path) ? LIMITS.maxFileBytes + 1 : 0;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of entry as AsyncIterable<Buffer>) {
      const part = chunk.subarray(0, Math.max(0, keep - size));
      if (part.length) chunks.push(part);
      size += part.length;
    }
    written += size;
    if (written > limits.maxWrittenBytes) throw tooLarge();

    // A temporary folder: nothing here is part of the app, so the build must not trace it.
    const target = join(/* turbopackIgnore: true */ dir, path);
    try {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, Buffer.concat(chunks), { flag: "wx" });
    } catch (error) {
      // Names that collide on this file system: the first one wins.
      if (!["EEXIST", "ENOTDIR", "EISDIR", "ENAMETOOLONG"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }
  }
  await feeding;
}

function before<T>(deadline: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(tooSlow()), Math.max(0, deadline - Date.now()));
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** Make one per job: its time budget starts now. */
export function archiveSource(limits = SERVERLESS_LIMITS): CodeSource {
  const deadline = Date.now() + limits.timeoutMs;
  return {
    async resolve(repo, ref) {
      if (ref && !isSafeRef(ref)) throw new UserError("That branch name is not allowed.");
      const token = await privateToken(repo);
      const response = await request(
        `${web()}/${repo.owner}/${repo.name}.git/info/refs?service=git-upload-pack`,
        {
          "User-Agent": "git/2 ChangeLens",
          ...(token ? { Authorization: `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}` } : {}),
        },
        30_000,
        NOT_FOUND,
      );
      const { refs, branch } = parseRefs(Buffer.from(await response.arrayBuffer()));
      if (ref && /^[0-9a-f]{40}$/i.test(ref)) return { sha: ref.toLowerCase(), branch: null };
      if (!ref) {
        const head = refs.get("HEAD");
        if (!head) throw new UserError("This repository has no commits.");
        return { sha: head, branch };
      }
      const sha = refs.get(`refs/heads/${ref}`) ?? refs.get(`refs/tags/${ref}^{}`) ?? refs.get(`refs/tags/${ref}`);
      if (!sha) throw new UserError("That branch or tag does not exist.");
      return { sha, branch: ref };
    },

    async analyze(repo, rev, subfolder, onProgress) {
      if (!/^[0-9a-f]{40}$/i.test(rev)) throw new UserError("That branch or commit is not allowed.");
      if (subfolder && !isSafeSubfolder(subfolder)) throw new UserError("That subfolder path is not allowed.");
      const token = await privateToken(repo);
      // A private archive comes through the API, which redirects to a one-off download address.
      const url = token
        ? `${api()}/repos/${repo.owner}/${repo.name}/tarball/${rev}`
        : `${codeload()}/${repo.owner}/${repo.name}/tar.gz/${rev}`;
      const dir = await mkdtemp(join(tmpdir(), "changelens-"));
      const work = async () => {
        const response = await request(
          url,
          { "User-Agent": "ChangeLens", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          Math.max(1, deadline - Date.now()),
          "That branch or commit does not exist.",
        );
        await unpack(Readable.fromWeb(response.body as ReadableStream), dir, subfolder, limits);
        const result = await analyzeDirectory(dir, {
          subfolder: subfolder || undefined,
          maxSourceFiles: limits.maxSourceFiles,
          onProgress,
        });
        result.cochanges = [];
        result.coverage.noHistory = true;
        return result;
      };
      try {
        return await before(deadline, work());
      } catch (error) {
        if (error instanceof ScanError) throw new UserError(error.message);
        throw error;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
