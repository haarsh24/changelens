import { describe, expect, it } from "vitest";
import type { ChangeType, Graph, GraphEdge, GraphNode } from "@changelens/shared";
import { computeImpact } from "../src/impact";
import { analyzed, tier } from "./helpers";

const GET_USER = "sym:src/lib/users.ts#getUser";

async function sample(changeType: ChangeType, nodeId = GET_USER) {
  const r = await analyzed("sample-app");
  return computeImpact(r.graph, [{ nodeId, changeType }], { coverage: r.coverage });
}

describe("impact on the sample app", () => {
  it("signature change: callers must update, then it fades with distance", async () => {
    const report = await sample("signature");
    expect(tier(report, "must_update")).toEqual([
      "file:tests/users.test.ts",
      "route:GET /api/profile",
      "sym:src/app/api/profile/route.ts#GET",
      "sym:src/lib/orders.ts#listOrders",
    ]);
    expect(tier(report, "likely")).toEqual([
      "page:/profile",
      "route:GET /api/orders",
      "sym:src/app/api/orders/route.ts#GET",
      "sym:src/app/profile/page.tsx#ProfilePage",
    ]);
    expect(tier(report, "check")).toEqual(["page:/orders", "sym:src/app/orders/page.tsx#OrdersPage"]);
    expect(report.risk.level).toBe("high");
    expect(report.testsToRun).toEqual(["tests/users.test.ts"]);
    expect(report.verdict).toBe("Changing the signature of `getUser` requires changes in 3 files. 3 more may be affected.");
  });

  it("rename: only direct references, including import lines", async () => {
    const report = await sample("rename");
    expect(tier(report, "must_update")).toEqual([
      "file:src/app/api/profile/route.ts",
      "file:src/lib/orders.ts",
      "file:tests/users.test.ts",
      "route:GET /api/profile",
      "sym:src/app/api/profile/route.ts#GET",
      "sym:src/lib/orders.ts#listOrders",
    ]);
    expect(tier(report, "likely")).toEqual([]);
    expect(tier(report, "check")).toEqual([]);
  });

  it("logic edit: nothing is 'must update'", async () => {
    const report = await sample("logic");
    expect(tier(report, "must_update")).toEqual([]);
    expect(tier(report, "likely")).toContain("sym:src/lib/orders.ts#listOrders");
    expect(tier(report, "check")).toContain("sym:src/app/api/orders/route.ts#GET");
    expect(report.verdict).toMatch(/^Editing `getUser` likely affects \d+ files?\./);
  });

  it("shows the proof for each item, back to the change", async () => {
    const report = await sample("signature");
    const page = report.affected.find((a) => a.nodeId === "sym:src/app/profile/page.tsx#ProfilePage")!;
    expect(page.path.map((p) => p.kind)).toEqual(["requests", "handled_by", "calls"]);
    expect(page.path.at(-1)).toMatchObject({ to: GET_USER, file: "src/app/api/profile/route.ts", line: 4 });
  });

  it("lists affected files no test reaches", async () => {
    const report = await sample("signature");
    expect(report.noTestsCover).toContain("src/lib/orders.ts");
    expect(report.noTestsCover).not.toContain("src/lib/users.ts");
  });

  it("never calls an unused item safe", async () => {
    const report = await sample("delete", "sym:src/app/orders/page.tsx#OrdersPage");
    const page = report.affected.filter((a) => a.nodeId !== "page:/orders");
    expect(page).toEqual([]);
    const lonely = await sample("delete", "page:/orders");
    expect(lonely.verdict).toBe("No dependents found for `/orders`. Dynamic use may not be visible.");
  });
});

// Hand-built graphs for the cap rules.
const n = (id: string, kind: GraphNode["kind"] = "function"): GraphNode => ({
  id,
  kind,
  name: id,
  path: `${id}.ts`,
  line: 1,
});
const e = (from: string, to: string, over: Partial<GraphEdge> = {}): GraphEdge => ({
  from,
  to,
  kind: "calls",
  confidence: "certain",
  typeOnly: false,
  file: `${from}.ts`,
  line: 1,
  ...over,
});
const run = (graph: Graph, changeType: ChangeType, nodeId = "t") => computeImpact(graph, [{ nodeId, changeType }]);

describe("impact rules", () => {
  it("a likely link can be no higher than likely affected", () => {
    const report = run({ nodes: [n("t"), n("a")], edges: [e("a", "t", { confidence: "likely" })] }, "signature");
    expect(tier(report, "likely")).toEqual(["a"]);
  });

  it("a possible link can be no higher than check, and stays that way downstream", () => {
    const graph = { nodes: [n("t"), n("a"), n("b")], edges: [e("a", "t", { confidence: "possible" }), e("b", "a")] };
    expect(tier(run(graph, "signature"), "check")).toEqual(["a", "b"]);
  });

  it("logic edits do not travel through type-only links", () => {
    const graph = { nodes: [n("t"), n("a")], edges: [e("a", "t", { typeOnly: true, kind: "references" })] };
    expect(run(graph, "logic").affected).toEqual([]);
    expect(run(graph, "signature").affected).toHaveLength(1);
  });

  it("keeps the strongest tier when a node is reached twice", () => {
    const graph = {
      nodes: [n("t"), n("a"), n("b")],
      edges: [e("a", "t", { confidence: "possible" }), e("b", "t"), e("a", "b")],
    };
    const a = run(graph, "signature").affected.find((x) => x.nodeId === "a")!;
    expect(a.tier).toBe("likely");
    expect(a.steps).toBe(2);
  });

  it("terminates on cycles and never lists the changed node", () => {
    const graph = { nodes: [n("t"), n("a")], edges: [e("a", "t"), e("t", "a")] };
    expect(run(graph, "delete").affected.map((x) => x.nodeId)).toEqual(["a"]);
  });

  it("readers of data the changed code writes are worth a check, except on rename", () => {
    const graph = {
      nodes: [n("t"), n("r"), n("m", "model")],
      edges: [e("t", "m", { kind: "writes" }), e("r", "m", { kind: "reads" })],
    };
    expect(tier(run(graph, "logic"), "check")).toEqual(["r"]);
    expect(run(graph, "rename").affected).toEqual([]);
  });

  it("renaming a handler never affects the route's callers", () => {
    const graph = {
      nodes: [n("t"), n("route", "route"), n("client")],
      edges: [e("route", "t", { kind: "handled_by" }), e("client", "route", { kind: "requests" })],
    };
    expect(run(graph, "rename").affected.map((x) => x.nodeId)).toEqual(["route"]);
    expect(run(graph, "signature").affected.map((x) => x.nodeId).sort()).toEqual(["client", "route"]);
  });

  it("choosing a file chooses its exported members", () => {
    const graph = {
      nodes: [n("f", "file"), { ...n("s"), parentId: "f", exported: true }, n("a")],
      edges: [e("a", "s")],
    };
    expect(tier(run(graph, "delete", "f"), "must_update")).toEqual(["a"]);
  });

  it("history links are shown as check, and labelled", () => {
    const graph = { nodes: [n("t"), n("other", "file")], edges: [] };
    const report = computeImpact(graph, [{ nodeId: "t", changeType: "logic" }], {
      cochanges: [{ file: "t.ts", other: "other.ts", count: 4, ratio: 0.8 }],
    });
    expect(report.affected).toMatchObject([{ nodeId: "other", tier: "check", source: "history" }]);
  });
});
