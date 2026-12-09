import { plural, type AnalysisResult, type Graph, type Overview } from "@changelens/shared";
import { indexGraph, summarize } from "./impact";

/**
 * Groups of files that depend on each other in a loop (Tarjan, iterative).
 * Only certain dependencies count. A guess is useful for impact ("check this one"), but a guess in a loop
 * would join separate loops into one large one that is not really there.
 */
export function findCycles(graph: Graph): string[][] {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const next = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (edge.typeOnly || edge.confidence !== "certain" || !["imports", "calls", "references", "extends"].includes(edge.kind)) continue;
    const from = nodes.get(edge.from)?.path;
    const to = nodes.get(edge.to)?.path;
    if (!from || !to || from === to) continue;
    if (!next.has(from)) next.set(from, new Set());
    next.get(from)!.add(to);
  }

  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];

  for (const start of next.keys()) {
    if (order.has(start)) continue;
    const work: { node: string; children: string[]; at: number }[] = [];
    const open = (node: string) => {
      order.set(node, order.size);
      low.set(node, order.get(node)!);
      stack.push(node);
      onStack.add(node);
      work.push({ node, children: [...(next.get(node) ?? [])], at: 0 });
    };
    open(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const child = frame.children[frame.at++];
      if (child !== undefined) {
        if (!order.has(child)) open(child);
        else if (onStack.has(child)) low.set(frame.node, Math.min(low.get(frame.node)!, order.get(child)!));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
      if (low.get(frame.node) === order.get(frame.node)) {
        const group: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          group.push(member);
        } while (member !== frame.node);
        if (group.length > 1) cycles.push(group.sort());
      }
    }
  }
  return cycles.sort((a, b) => b.length - a.length);
}

export function buildOverview(result: AnalysisResult): Overview {
  const { graph, stats, coverage } = result;
  const index = indexGraph(graph);

  const riskiest = graph.nodes
    .filter((n) => !["file", "test", "package", "env"].includes(n.kind))
    .map((node) => {
      const files = new Set<string>();
      for (const edge of index.incoming.get(node.id) ?? []) {
        const path = index.nodes.get(edge.from)?.path;
        if (path && path !== node.path) files.add(path);
      }
      return { node: summarize(node), dependents: files.size };
    })
    .filter((entry) => entry.dependents >= 2)
    .sort((a, b) => b.dependents - a.dependents || a.node.id.localeCompare(b.node.id))
    .slice(0, 8);

  let summary: string;
  if (!stats.files) {
    summary = "No TypeScript, JavaScript, Python or Java files were found, so nothing was analysed.";
  } else {
    const parts = [plural(stats.files, "file"), plural(stats.symbols, "symbol")];
    if (stats.routes) parts.push(plural(stats.routes, "API route"));
    const top = riskiest[0];
    summary =
      `${stats.languages.join(" and ")}: ${parts.join(", ")}.` +
      (top ? ` \`${top.node.name}\` is used by the most files (${top.dependents}).` : "");
  }

  return { summary, stats, riskiest, cycles: findCycles(graph).slice(0, 20), coverage };
}
