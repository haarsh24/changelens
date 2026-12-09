import { reportToMarkdown } from "@changelens/shared";
import { requireReport } from "@/server/access";
import { HttpError, route } from "@/server/http";
import { repoInfo } from "@/server/serialize";
import { sourceLink } from "@/server/source";

export const GET = route<{ id: string }>(async (request, { id }) => {
  const { report, repo } = await requireReport(id);
  if (!report.data) throw new HttpError(409, "This report is not ready yet.");
  const sha = report.data.commitSha ?? null;
  const origin = process.env.APP_URL || new URL(request.url).origin;
  const markdown = reportToMarkdown(report.data, {
    repo: repoInfo(repo).label,
    link: repo.source === "github" ? (path, line) => sourceLink(repo, sha, path, line)! : undefined,
    reportUrl: `${origin}/r/${id}`,
  });
  return new Response(markdown, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" },
  });
});
