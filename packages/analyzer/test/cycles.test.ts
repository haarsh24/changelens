import { describe, expect, it } from "vitest";
import type { Confidence, Graph, GraphEdge, GraphNode } from "@changelens/shared";
import { findCycles } from "../src/overview";

const file = (id: string) => ({ id, kind: "file", name: id, path: id }) as GraphNode;
const calls = (from: string, to: string, confidence: Confidence): GraphEdge => ({
  from,
  to,
  kind: "calls",
  confidence,
  typeOnly: false,
  file: from,
  line: 1,
});
const graph = (edges: GraphEdge[]): Graph => ({ nodes: ["a.ts", "b.ts", "c.ts"].map(file), edges });

describe("circular dependencies", () => {
  it("reports a loop made of certain dependencies", () => {
    expect(findCycles(graph([calls("a.ts", "b.ts", "certain"), calls("b.ts", "a.ts", "certain")]))).toEqual([["a.ts", "b.ts"]]);
  });

  it("does not report a loop that only closes through a guess", () => {
    expect(findCycles(graph([calls("a.ts", "b.ts", "certain"), calls("b.ts", "a.ts", "likely")]))).toEqual([]);
    expect(findCycles(graph([calls("a.ts", "b.ts", "certain"), calls("b.ts", "a.ts", "possible")]))).toEqual([]);
  });

  it("does not let a guess join two separate loops into one", () => {
    const edges = [
      calls("a.ts", "b.ts", "certain"),
      calls("b.ts", "a.ts", "certain"),
      calls("c.ts", "c2.ts", "certain"),
      calls("c2.ts", "c.ts", "certain"),
      calls("b.ts", "c.ts", "likely"),
      calls("c2.ts", "a.ts", "likely"),
    ];
    const nodes = ["a.ts", "b.ts", "c.ts", "c2.ts"].map(file);
    expect(findCycles({ nodes, edges }).map((c) => c.length)).toEqual([2, 2]);
  });
});
