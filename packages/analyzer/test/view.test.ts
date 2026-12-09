import { describe, expect, it } from "vitest";
import { LIMITS, reportToMarkdown, type Graph } from "@changelens/shared";
import { computeImpact } from "../src/impact";
import { findCycles } from "../src/overview";
import { buildView } from "../src/view";
import { analyzed } from "./helpers";

describe("dependency view", () => {
  it("starts at folder level, opening a lone top folder", async () => {
    const r = await analyzed("sample-app");
    const view = buildView(r.graph, findCycles(r.graph), {});
    const ids = view.nodes.map((n) => n.id);
    expect(ids).toContain("folder:src/lib");
    expect(ids.filter((id) => id.startsWith("sym:"))).toEqual([]);
    expect(view.edges.some((e) => e.from === "folder:src/app" && e.to === "folder:src/lib")).toBe(true);
  });

  it("opens folders into files and files into symbols", async () => {
    const r = await analyzed("sample-app");
    const view = buildView(r.graph, [], { expanded: ["folder:src", "folder:src/lib", "file:src/lib/users.ts"] });
    expect(view.nodes.map((n) => n.id)).toContain("sym:src/lib/users.ts#getUser");
    expect(view.edges.some((e) => e.to === "sym:src/lib/users.ts#getUser")).toBe(true);
  });

  it("hides packages until asked", async () => {
    const r = await analyzed("sample-app");
    expect(buildView(r.graph, [], {}).nodes.some((n) => n.id === "folder:~packages")).toBe(false);
    expect(buildView(r.graph, [], { packages: true }).nodes.some((n) => n.id === "folder:~packages")).toBe(true);
  });

  it("never shows more than the limit, and says how many are grouped", () => {
    const graph: Graph = {
      nodes: Array.from({ length: 400 }, (_, i) => ({ id: `file:f${i}.ts`, kind: "file", name: `f${i}.ts`, path: `f${i}.ts`, line: 1 })),
      edges: [],
    };
    const view = buildView(graph, [], {});
    expect(view.nodes).toHaveLength(LIMITS.maxGraphNodes);
    expect(view.grouped).toBe(400 - (LIMITS.maxGraphNodes - 1));
  });
});

describe("markdown export", () => {
  it("lists the verdict, each affected item with its place, and what may be missed", async () => {
    const r = await analyzed("sample-app");
    const report = computeImpact(r.graph, [{ nodeId: "sym:src/lib/users.ts#getUser", changeType: "signature" }]);
    const markdown = reportToMarkdown(report, {
      repo: "acme/shop",
      link: (path, line) => `https://github.com/acme/shop/blob/abc/${path}#L${line}`,
    });
    expect(markdown).toContain("Changing the signature of `getUser` requires changes in 3 files.");
    expect(markdown).toContain("### Must update");
    expect(markdown).toContain("[`src/lib/orders.ts:5`](https://github.com/acme/shop/blob/abc/src/lib/orders.ts#L5)");
    expect(markdown).toContain("### May be missed");
  });
});
