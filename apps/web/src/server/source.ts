import "server-only";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { redactLines } from "@changelens/shared";
import type { Repo } from "@changelens/db";
import { getFileContent, permalink } from "@changelens/worker/github";
import { getViewer } from "./session";

const SAMPLE = "packages/analyzer/fixtures/sample-app";

// The working folder is apps/web locally; a host may start the function at the project root.
const sampleRoot = () => {
  if (process.env.SAMPLE_APP_DIR) return process.env.SAMPLE_APP_DIR;
  const fromWeb = resolve(/* turbopackIgnore: true */ process.cwd(), "../..", SAMPLE);
  return existsSync(fromWeb) ? fromWeb : resolve(/* turbopackIgnore: true */ process.cwd(), SAMPLE);
};

export function sourceLink(repo: Repo, sha: string | null, path: string, line?: number | null): string | null {
  return repo.source === "github" && sha ? permalink(repo.owner, repo.name, sha, path, line) : null;
}

async function readSource(repo: Repo, sha: string, path: string): Promise<string | null> {
  if (repo.source === "sample") {
    const root = sampleRoot();
    const file = resolve(root, path);
    return file.startsWith(root + sep) ? readFile(/* turbopackIgnore: true */ file, "utf8").catch(() => null) : null;
  }
  const token = repo.isPrivate ? (await getViewer())?.token : undefined;
  return getFileContent(repo.owner, repo.name, sha, path, token);
}

/** A few redacted lines around one line, read at the analysed commit and not kept. */
export async function readSnippet(repo: Repo, sha: string, path: string, line: number, context = 3) {
  const content = await readSource(repo, sha, path);
  if (content === null) return null;
  const lines = redactLines(content.split(/\r?\n/));
  const start = Math.max(1, line - context);
  return lines.slice(start - 1, line + context).map((text, i) => ({ n: start + i, text: text.slice(0, 400) }));
}
