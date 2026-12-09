import { requireAnalysis } from "@/server/access";
import { closeAbandonedWork } from "@/server/dispatch";
import { route } from "@/server/http";
import { analysisInfo } from "@/server/serialize";

export const GET = route<{ id: string }>(async (_request, { id }) => {
  let { analysis, repo } = await requireAnalysis(id);
  const unfinished = analysis.status === "queued" || analysis.status === "running";
  if (unfinished && (await closeAbandonedWork(analysis))) ({ analysis, repo } = await requireAnalysis(id));
  return analysisInfo(analysis, repo);
});
