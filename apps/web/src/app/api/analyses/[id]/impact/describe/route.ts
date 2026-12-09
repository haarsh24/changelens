import { z } from "zod";
import { summarize } from "@changelens/analyzer/impact";
import type { Candidate } from "@/lib/api-types";
import { requireReadyAnalysis } from "@/server/access";
import { withAi } from "@/server/ai";
import { suggestTargets } from "@/server/ai-core";
import { readBody, route } from "@/server/http";

const body = z.object({ text: z.string().trim().min(3).max(600) });

export const POST = route<{ id: string }>(async (request, { id }): Promise<{ candidates: Candidate[] }> => {
  const { text } = await readBody(request, body);
  const { repo, data } = await requireReadyAnalysis(id);
  const candidates = await withAi(request, repo, (client) => suggestTargets(client, text, data.graph.nodes, summarize));
  return { candidates };
});
