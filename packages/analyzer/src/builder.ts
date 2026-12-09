import { createHash } from "node:crypto";
import type { Confidence, Graph, GraphEdge, GraphNode } from "@changelens/shared";

export const RANK: Record<Confidence, number> = { possible: 1, likely: 2, certain: 3 };

export const hash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 12);

export const fileId = (path: string) => `file:${path}`;
export const symbolId = (path: string, name: string) => `sym:${path}#${name}`;

export class GraphBuilder {
  private nodes = new Map<string, GraphNode>();
  private edges = new Map<string, GraphEdge>();

  addNode(node: GraphNode): GraphNode {
    const existing = this.nodes.get(node.id);
    if (existing) return existing;
    this.nodes.set(node.id, node);
    return node;
  }

  node(id: string): GraphNode | undefined {
    return this.nodes.get(id);
  }

  allNodes(): GraphNode[] {
    return [...this.nodes.values()];
  }

  addEdge(edge: Omit<GraphEdge, "confidence" | "typeOnly"> & Partial<Pick<GraphEdge, "confidence" | "typeOnly">>) {
    const next: GraphEdge = { confidence: "certain", typeOnly: false, ...edge };
    if (next.from === next.to) return;
    const key = `${next.from}\u0000${next.to}\u0000${next.kind}`;
    const existing = this.edges.get(key);
    if (!existing) {
      this.edges.set(key, next);
      return;
    }
    const typeOnly = existing.typeOnly && next.typeOnly;
    const reexport = Boolean(existing.reexport && next.reexport);
    // Keep the most reliable evidence.
    const best = RANK[next.confidence] > RANK[existing.confidence] || (existing.typeOnly && !next.typeOnly) ? next : existing;
    this.edges.set(key, { ...best, typeOnly, ...(reexport ? { reexport } : { reexport: undefined }) });
  }

  build(): Graph {
    // Drop links that point at nothing.
    const edges = [...this.edges.values()].filter((e) => this.nodes.has(e.from) && this.nodes.has(e.to));
    return { nodes: [...this.nodes.values()], edges };
  }
}
