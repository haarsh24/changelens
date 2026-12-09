/** Turns two analyses of a pull request (base and head) into a list of changes. */
import type { Graph, GraphNode, Target } from "@changelens/shared";

/** True when every existing call would still be valid: only optional parameters were added. */
function compatible(before: GraphNode, after: GraphNode): boolean {
  if (!before.params || !after.params || before.returns !== after.returns) return false;
  if (after.params.length < before.params.length) return false;
  if (!before.params.every((param, i) => after.params![i] === param)) return false;
  return after.params.slice(before.params.length).every((p) => /^[^:]*\?/.test(p));
}

export function diffGraphs(base: Graph, head: Graph, changedFiles: string[]): { targets: Target[]; added: string[] } {
  const changed = new Set(changedFiles);
  const headById = new Map(head.nodes.map((n) => [n.id, n]));
  const baseIds = new Set(base.nodes.map((n) => n.id));
  const added = head.nodes.filter((n) => !baseIds.has(n.id) && n.path && changed.has(n.path));
  const claimed = new Set<string>();
  const targets: Target[] = [];
  const push = (nodeId: string, changeType: Target["changeType"]) => targets.push({ nodeId, changeType, exact: true });

  const hasDirectImporters = new Set(base.edges.filter((e) => e.kind === "imports").map((e) => e.to));

  for (const node of base.nodes) {
    if (!node.path || !changed.has(node.path) || node.kind === "test") continue;
    const after = headById.get(node.id);

    if (node.kind === "file") {
      if (after && after.bodyHash !== node.bodyHash) push(node.id, "logic");
      else if (!after && hasDirectImporters.has(node.id)) push(node.id, "delete");
      continue;
    }
    if (node.kind === "route" || node.kind === "page") {
      if (!after) push(node.id, "delete");
      continue;
    }
    if (after) {
      const shapeChanged = after.sigHash !== node.sigHash;
      const bodyChanged = after.bodyHash !== node.bodyHash;
      if ((node.kind === "type" || node.kind === "model") && (shapeChanged || bodyChanged)) push(node.id, "signature");
      else if (shapeChanged) push(node.id, compatible(node, after) ? "logic" : "signature");
      else if (bodyChanged) push(node.id, "logic");
      continue;
    }
    const moved = added.find(
      (a) =>
        !claimed.has(a.id) && a.kind === node.kind && a.bodyHash === node.bodyHash && a.sigHash === node.sigHash && !!a.bodyHash,
    );
    if (moved) claimed.add(moved.id);
    push(node.id, moved ? "rename" : "delete");
  }

  return { targets, added: added.filter((a) => !claimed.has(a.id)).map((a) => a.id) };
}
