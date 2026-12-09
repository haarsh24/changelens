/** For a long-running worker: a real clone, history included, parsed in a separate process. */
import type { Repo } from "@changelens/db";
import { githubRemote, resolveRef, withCheckout, type Remote } from "./git";
import { analyzeInSandbox } from "./sandbox";
import { privateToken, type CodeSource } from "./source";

const fromGitHub = async (repo: Repo) => githubRemote(repo.owner, repo.name, await privateToken(repo));

export const gitSource = (remoteFor: (repo: Repo) => Promise<Remote> = fromGitHub): CodeSource => ({
  resolve: async (repo, ref) => resolveRef(await remoteFor(repo), ref),
  analyze: async (repo, rev, subfolder, onProgress) =>
    withCheckout(await remoteFor(repo), rev, { subfolder: subfolder || undefined }, (dir) =>
      analyzeInSandbox(dir, { subfolder: subfolder || undefined, onProgress }),
    ),
});
