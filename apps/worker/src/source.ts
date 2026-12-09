import type { Repo } from "@changelens/db";
import type { AnalysisResult, Progress } from "@changelens/shared";
import { UserError } from "./errors";
import { installationToken } from "./github";

/** Where a repository's code comes from, and where it is parsed. */
export interface CodeSource {
  resolve(repo: Repo, ref?: string | null): Promise<{ sha: string; branch: string | null }>;
  analyze(repo: Repo, rev: string, subfolder: string, onProgress?: (progress: Progress) => void): Promise<AnalysisResult>;
}

/** A short-lived token for a private repository; public ones are read with none. */
export async function privateToken(repo: Repo): Promise<string | undefined> {
  if (!repo.isPrivate) return undefined;
  const auth = await installationToken(repo.owner, repo.name);
  if (!auth) throw new UserError("The ChangeLens GitHub App no longer has access to this repository.");
  return auth.token;
}
