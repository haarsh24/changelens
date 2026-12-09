import type { Snippet } from "@/lib/api-types";
import { requireReadyAnalysis } from "@/server/access";
import { HttpError, notFound, route } from "@/server/http";
import { readSnippet, sourceLink } from "@/server/source";

export const GET = route<{ id: string }>(async (request, { id }): Promise<Snippet> => {
  const { analysis, repo, data } = await requireReadyAnalysis(id);
  const query = new URL(request.url).searchParams;
  const path = query.get("path") ?? "";
  const line = Number(query.get("line"));
  // Only files this analysis read can be fetched.
  if (!data.graph.nodes.some((n) => n.path === path) || !Number.isInteger(line) || line < 1) throw notFound();

  const lines = await readSnippet(repo, analysis.sha!, path, line);
  if (!lines) throw new HttpError(502, "The code could not be fetched from GitHub just now.");
  return { lines, url: sourceLink(repo, analysis.sha, path, line) };
});
