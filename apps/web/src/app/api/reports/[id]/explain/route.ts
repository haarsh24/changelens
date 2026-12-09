import { updateReport } from "@changelens/db";
import type { AiExplanation } from "@/lib/api-types";
import { requireReport } from "@/server/access";
import { withAi } from "@/server/ai";
import { explainReport, type Snippets } from "@/server/ai-core";
import { HttpError, route } from "@/server/http";
import { readSnippet } from "@/server/source";

export const POST = route<{ id: string }>(async (request, { id }): Promise<AiExplanation> => {
  const { report, repo } = await requireReport(id);
  if (report.ai) return report.ai;
  const data = report.data;
  if (!data) throw new HttpError(409, "This report is not ready yet.");

  const explanation = await withAi(request, repo, async (client) => {
    // The lines that prove the most urgent items, secrets masked.
    const proof = data.affected.filter((item) => item.tier === "must_update" && item.path[0]).slice(0, 5);
    const snippets: Snippets = [];
    for (const item of proof) {
      const step = item.path[0]!;
      const lines = data.commitSha ? await readSnippet(repo, data.commitSha, step.file, step.line, 2) : null;
      if (lines) snippets.push({ file: step.file, lines });
    }
    return explainReport(client, data, snippets);
  });
  await updateReport(id, { ai: explanation });
  return explanation;
});
