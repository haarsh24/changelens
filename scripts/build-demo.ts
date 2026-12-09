/**
 * Builds the homepage demo by running the real engine over the bundled sample app, so the homepage
 * never shows something the product cannot do. Run `npm run demo` after changing either.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { analyzeDirectory } from "../packages/analyzer/src/index";
import { computeImpact } from "../packages/analyzer/src/impact";
import type { ChangeType, Tier } from "../packages/shared/src/index";
import type { Demo, DemoLink, DemoRipple } from "../apps/web/src/data/demo-types";

const root = resolve(import.meta.dirname, "..");
const sample = join(root, "packages/analyzer/fixtures/sample-app");
export const DEMO_FILE = join(root, "apps/web/src/data/demo.json");

type Point = [number, number];

/** Where each item sits: wide screens read left to right, narrow ones top to bottom. */
const LAYOUT: Record<string, { label: string; wide: Point; narrow: Point }> = {
  "model:User": { label: "User table", wide: [90, 100], narrow: [60, 34] },
  "sym:src/lib/db.ts#prisma": { label: "prisma", wide: [90, 220], narrow: [180, 34] },
  "model:Order": { label: "Order table", wide: [90, 340], narrow: [300, 34] },
  "sym:src/lib/users.ts#displayName": { label: "displayName", wide: [295, 50], narrow: [96, 128] },
  "sym:src/lib/users.ts#getUser": { label: "getUser", wide: [295, 200], narrow: [248, 128] },
  "file:tests/users.test.ts": { label: "users.test.ts", wide: [500, 50], narrow: [60, 234] },
  "sym:src/components/Avatar.tsx#Avatar": { label: "Avatar", wide: [500, 128], narrow: [60, 336] },
  "route:GET /api/profile": { label: "GET /api/profile", wide: [500, 220], narrow: [180, 234] },
  "sym:src/lib/orders.ts#listOrders": { label: "listOrders", wide: [500, 340], narrow: [300, 234] },
  "page:/profile": { label: "/profile", wide: [705, 174], narrow: [180, 336] },
  "route:GET /api/orders": { label: "GET /api/orders", wide: [705, 340], narrow: [300, 336] },
  "page:/orders": { label: "/orders", wide: [910, 340], narrow: [300, 430] },
};

const RANK: Record<Tier, number> = { must_update: 0, likely: 1, check: 2 };

export async function buildDemo(): Promise<Demo> {
  const { graph, cochanges, coverage } = await analyzeDirectory(sample);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  // A route or page and the function that handles it are one item here.
  const merged = new Map(graph.edges.filter((e) => e.kind === "handled_by").map((e) => [e.to, e.from]));
  const shown = (id: string) => {
    const target = merged.get(id) ?? id;
    return target in LAYOUT ? target : null;
  };

  const nodes = Object.entries(LAYOUT).map(([id, place]) => {
    const node = byId.get(id);
    if (!node) throw new Error(`The sample app no longer has ${id}. Update LAYOUT in scripts/build-demo.ts.`);
    // Models have no source file of their own in the graph.
    return { id, kind: node.kind, file: node.path ?? "prisma/schema.prisma", line: node.line ?? 1, ...place };
  });

  const links = new Map<string, DemoLink>();
  for (const edge of graph.edges) {
    // Imports repeat what the calls and references already say.
    if (edge.kind === "imports") continue;
    const from = shown(edge.from);
    const to = shown(edge.to);
    if (!from || !to || from === to || links.has(`${from}>${to}`)) continue;
    links.set(`${from}>${to}`, { from, to, kind: edge.kind, file: edge.file, line: edge.line });
  }

  const ripples: Demo["ripples"] = {};
  for (const node of nodes) {
    const changeType: ChangeType = node.kind === "test" ? "logic" : "signature";
    const report = computeImpact(graph, [{ nodeId: node.id, changeType }], { cochanges, coverage });
    const affected: DemoRipple["affected"] = {};
    for (const item of report.affected) {
      const id = shown(item.nodeId);
      if (!id || id === node.id) continue;
      const known = affected[id];
      if (known && (RANK[known.tier] < RANK[item.tier] || (known.tier === item.tier && known.why))) continue;
      const step = item.path.find((s) => s.kind !== "handled_by");
      const from = step && shown(step.from);
      const to = step && shown(step.to);
      affected[id] = {
        tier: item.tier,
        steps: item.steps,
        why: step && from && to ? { from, to, kind: step.kind, file: step.file, line: step.line } : null,
      };
    }
    const mustFiles = new Set(
      report.affected.filter((i) => i.tier === "must_update").map((i) => report.nodes[i.nodeId]?.path).filter(Boolean),
    ).size;
    const kinds = report.affected.map((i) => report.nodes[i.nodeId]?.kind);
    ripples[node.id] = {
      changeType,
      verdict: report.verdict,
      mustFiles,
      routes: kinds.filter((k) => k === "route").length,
      pages: kinds.filter((k) => k === "page").length,
      affected,
    };
  }

  const proofFile = "src/lib/orders.ts";
  const why = ripples["sym:src/lib/users.ts#getUser"]!.affected["sym:src/lib/orders.ts#listOrders"]!.why!;
  const source = (await readFile(join(sample, proofFile), "utf8")).split("\n");
  const code = source
    .slice(why.line - 2, why.line + 1)
    .map((text, i) => ({ n: why.line - 1 + i, text }));

  return {
    nodes,
    links: [...links.values()],
    ripples,
    proof: { name: "listOrders", why: "calls getUser", file: proofFile, line: why.line, code },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await writeFile(DEMO_FILE, JSON.stringify(await buildDemo(), null, 2) + "\n");
  console.log(`Wrote ${DEMO_FILE}`);
}
