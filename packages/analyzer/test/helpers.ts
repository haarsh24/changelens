import { fileURLToPath } from "node:url";
import type { AnalysisResult, EdgeKind, GraphEdge, ImpactReport, Tier } from "@changelens/shared";
import { analyzeDirectory } from "../src/index";

export const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

const cache = new Map<string, Promise<AnalysisResult>>();
export function analyzed(name: string): Promise<AnalysisResult> {
  if (!cache.has(name)) cache.set(name, analyzeDirectory(fixture(name)));
  return cache.get(name)!;
}

export function edges(result: AnalysisResult, from: string, to: string, kind?: EdgeKind): GraphEdge[] {
  return result.graph.edges.filter((e) => e.from === from && e.to === to && (!kind || e.kind === kind));
}

export const node = (result: AnalysisResult, id: string) => result.graph.nodes.find((n) => n.id === id);

export function tier(report: ImpactReport, t: Tier): string[] {
  return report.affected
    .filter((a) => a.tier === t && a.source === "code")
    .map((a) => a.nodeId)
    .sort();
}
