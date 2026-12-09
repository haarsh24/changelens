import { z } from "zod";
import { computeImpact } from "@changelens/analyzer/impact";
import { createReport } from "@changelens/db";
import { changeTypesFor } from "@changelens/shared";
import { requireReadyAnalysis } from "@/server/access";
import { HttpError, readBody, route } from "@/server/http";

const body = z.object({
  targets: z
    .array(z.object({ nodeId: z.string().max(600), changeType: z.enum(["logic", "signature", "rename", "delete"]) }))
    .min(1)
    .max(20),
});

export const POST = route<{ id: string }>(async (request, { id }) => {
  const { targets } = await readBody(request, body);
  const { analysis, repo, data } = await requireReadyAnalysis(id);
  for (const target of targets) {
    const node = data.graph.nodes.find((n) => n.id === target.nodeId);
    if (!node) throw new HttpError(404, "That item is not part of this analysis.");
    if (!changeTypesFor(node.kind).some((c) => c.value === target.changeType)) {
      throw new HttpError(400, "That kind of change does not apply to this item.");
    }
  }
  const report = computeImpact(data.graph, targets, { cochanges: data.cochanges, coverage: data.coverage });
  report.analysisId = id;
  report.commitSha = analysis.sha ?? undefined;
  const reportId = await createReport({ repoId: repo.id, analysisId: id, data: report });
  return { reportId, report };
});
