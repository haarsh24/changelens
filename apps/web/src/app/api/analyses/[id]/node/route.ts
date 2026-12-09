import { indexGraph, summarize } from "@changelens/analyzer/impact";
import type { GraphEdge } from "@changelens/shared";
import type { NodeDetails, NodeLink } from "@/lib/api-types";
import { requireReadyAnalysis } from "@/server/access";
import { notFound, route } from "@/server/http";
import { sourceLink } from "@/server/source";

export const GET = route<{ id: string }>(async (request, { id }): Promise<NodeDetails> => {
  const { analysis, repo, data } = await requireReadyAnalysis(id);
  const index = indexGraph(data.graph);
  const node = index.nodes.get(new URL(request.url).searchParams.get("id") ?? "");
  if (!node) throw notFound();

  const links = (edges: GraphEdge[] | undefined, end: "from" | "to"): NodeLink[] => {
    const seen = new Map<string, NodeLink>();
    for (const edge of edges ?? []) {
      const other = index.nodes.get(edge[end]);
      // One row per neighbour: a real use beats the import line that brings it in.
      if (!other || (seen.has(other.id) && edge.kind === "imports")) continue;
      if (seen.has(other.id) && seen.get(other.id)!.kind !== "imports") continue;
      seen.set(other.id, {
        node: summarize(other),
        kind: edge.kind,
        confidence: edge.confidence,
        file: edge.file,
        line: edge.line,
      });
    }
    return [...seen.values()].sort((a, b) => a.node.id.localeCompare(b.node.id)).slice(0, 200);
  };

  return {
    node: { ...summarize(node), version: node.version },
    url: node.path ? sourceLink(repo, analysis.sha, node.path, node.line) : null,
    uses: links(index.outgoing.get(node.id), "to"),
    usedBy: links(index.incoming.get(node.id), "from"),
  };
});
