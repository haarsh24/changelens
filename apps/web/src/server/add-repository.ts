import "server-only";
import {
  createAnalysis,
  createReport,
  findRepo,
  latestReadyAnalysis,
  linkUserRepo,
  updateRepo,
  upsertRepo,
} from "@changelens/db";
import { isSafeRef, isSafeSubfolder, parseGitHubUrl, SAMPLE_REPO } from "@changelens/shared";
import { getRepoInfo, installationToken, publicRepoStatus } from "@changelens/worker/github";
import { canView } from "./access";
import { startAnalysis, startPullRequest } from "./dispatch";
import { HttpError } from "./http";
import { enforceLimit } from "./limit";
import { getViewer } from "./session";

const MISSING = "Repository not found. If it is private, sign in and install the ChangeLens GitHub App on it.";

export const installUrl = () =>
  process.env.GITHUB_APP_SLUG ? `https://github.com/apps/${process.env.GITHUB_APP_SLUG}/installations/new` : null;

export async function addRepository(
  request: Request,
  input: { url: string; ref?: string; subfolder?: string; preferCached?: boolean },
): Promise<{ analysisId: string } | { reportId: string }> {
  if (input.url === "sample") {
    const sample = await findRepo(SAMPLE_REPO.owner, SAMPLE_REPO.name);
    const latest = sample && (await latestReadyAnalysis(sample.id));
    if (!latest) throw new HttpError(503, "The sample is still being prepared. Try again in a few seconds.");
    return { analysisId: latest.id };
  }

  const target = parseGitHubUrl(input.url);
  const subfolder = (input.subfolder ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (subfolder && !isSafeSubfolder(subfolder)) throw new HttpError(400, "That subfolder path is not allowed.");
  const ref = input.ref?.trim() || target.ref;
  if (ref && !isSafeRef(ref)) throw new HttpError(400, "That branch name is not allowed.");

  const viewer = await getViewer();
  let repo = await findRepo(target.owner, target.repo);

  if (viewer) {
    const info = await getRepoInfo(target.owner, target.repo, viewer.token).catch(() => null);
    if (info?.private) {
      const installed = await installationToken(target.owner, target.repo);
      if (!installed) {
        throw new HttpError(400, "Install the ChangeLens GitHub App on this repository first.", {
          installUrl: installUrl(),
        });
      }
      repo = await upsertRepo({
        owner: target.owner,
        name: target.repo,
        isPrivate: true,
        installationId: installed.installationId,
      });
    } else if (info && repo?.isPrivate) {
      await updateRepo(repo.id, { isPrivate: false });
      repo = { ...repo, isPrivate: false };
    }
  }
  if (repo?.isPrivate && !(await canView(repo, viewer))) {
    // It may only have been unreadable for a while: ask GitHub whether it is public again.
    const info = await getRepoInfo(target.owner, target.repo).catch(() => null);
    if (!info || info.private) throw new HttpError(404, MISSING);
    await updateRepo(repo.id, { isPrivate: false });
    repo = { ...repo, isPrivate: false };
  }

  // A repository this machine has never seen, and that GitHub will not show: say so here, beside the input.
  // Left to the analysis it would fail, be marked private, and the visitor could not even open the failure.
  if (!repo && (await publicRepoStatus(target.owner, target.repo)) === "missing") throw new HttpError(404, MISSING);

  repo ??= await upsertRepo({ owner: target.owner, name: target.repo });
  if (viewer) await linkUserRepo(viewer.user.id, repo.id);

  if (!target.pr && !ref && input.preferCached) {
    const latest = await latestReadyAnalysis(repo.id, subfolder);
    if (latest) return { analysisId: latest.id };
  }

  const key = await enforceLimit(request, viewer);
  if (target.pr) {
    const reportId = await createReport({ repoId: repo.id, status: "pending", prNumber: target.pr, ipHash: key });
    await startPullRequest(reportId);
    return { reportId };
  }
  const analysisId = await createAnalysis({ repoId: repo.id, ref, subfolder, ipHash: key });
  await startAnalysis(analysisId);
  return { analysisId };
}
