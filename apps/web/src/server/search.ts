import "server-only";
import { summarize } from "@changelens/analyzer/impact";
import type { Graph, NodeSummary } from "@changelens/shared";

/** Exact names first, then prefixes, then anything containing the words; code before packages. */
export function searchNodes(graph: Graph, query: string, limit = 20): NodeSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: { score: number; node: Graph["nodes"][number] }[] = [];
  for (const node of graph.nodes) {
    const name = node.name.toLowerCase();
    const path = node.path?.toLowerCase() ?? "";
    let score = 0;
    if (name === q) score = 100;
    else if (name.startsWith(q)) score = 80;
    else if (name.includes(q)) score = 60;
    else if (path.includes(q)) score = node.kind === "file" || node.kind === "test" ? 45 : 20;
    else if (`${path}#${name}`.includes(q)) score = 30;
    else continue;
    if (node.kind === "package" || node.kind === "env") score -= 5;
    scored.push({ score, node });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.node.name.length - b.node.name.length || a.node.id.localeCompare(b.node.id))
    .slice(0, limit)
    .map(({ node }) => summarize(node));
}
