import { z } from "zod";
import { createReport } from "@changelens/db";
import { parseGitHubUrl } from "@changelens/shared";
import { requireAnalysis } from "@/server/access";
import { startPullRequest } from "@/server/dispatch";
import { HttpError, readBody, route } from "@/server/http";
import { enforceLimit } from "@/server/limit";
import { getViewer } from "@/server/session";

// On Vercel the check runs inside this request.
export const maxDuration = 300;

export const POST = route<{ id: string }>(async (request, { id }) => {
  const { url } = await readBody(request, z.object({ url: z.string().max(300) }));
  const { repo } = await requireAnalysis(id);
  if (repo.source !== "github") throw new HttpError(400, "The bundled sample has no pull requests.");
  const target = parseGitHubUrl(url);
  if (!target.pr) throw new HttpError(400, "Paste a pull request link, such as github.com/owner/repo/pull/12.");
  if (`${target.owner}/${target.repo}`.toLowerCase() !== repo.slug) {
    throw new HttpError(400, `That pull request is not from ${repo.owner}/${repo.name}.`);
  }
  const key = await enforceLimit(request, await getViewer());
  const reportId = await createReport({ repoId: repo.id, status: "pending", prNumber: target.pr, ipHash: key });
  await startPullRequest(reportId);
  return { reportId };
});
