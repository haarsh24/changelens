import type { ReportInfo } from "@/lib/api-types";
import { requireReport } from "@/server/access";
import { closeAbandonedWork } from "@/server/dispatch";
import { route } from "@/server/http";
import { repoInfo } from "@/server/serialize";

export const GET = route<{ id: string }>(async (_request, { id }): Promise<ReportInfo> => {
  let { report, repo } = await requireReport(id);
  if (report.status === "pending" && (await closeAbandonedWork(report))) ({ report, repo } = await requireReport(id));
  return {
    id: report.id,
    status: report.status as ReportInfo["status"],
    stage: report.stage,
    error: report.error,
    report: report.data,
    ai: report.ai,
    createdAt: report.createdAt.toISOString(),
    analysisId: report.analysisId,
    prNumber: report.prNumber,
    repo: repoInfo(repo),
  };
});
