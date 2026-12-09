import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeDirectory, buildOverview, computeImpact, diffGraphs } from "../src/index";

async function repo(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "cl-test-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

describe("untrusted checkouts", () => {
  it("never follows a symlink out of the repository", async () => {
    const outside = await repo({ "secret.ts": "export const leaked = 'outside';\n" });
    const root = await repo({ "a.ts": "export const a = 1;\n" });
    await symlink(join(outside, "secret.ts"), join(root, "linked.ts"));
    await symlink(outside, join(root, "folder"));
    const result = await analyzeDirectory(root);
    expect(result.graph.nodes.map((n) => n.id).filter((id) => /leaked|linked|folder/.test(id))).toEqual([]);
    expect(result.coverage.skipped).toContainEqual({ reason: "symlink", count: 2 });
  });

  it("refuses a subfolder that climbs out", async () => {
    const root = await repo({ "a.ts": "export const a = 1;\n" });
    await expect(analyzeDirectory(root, { subfolder: "../" })).rejects.toThrow("not allowed");
  });

  it("says nothing was analysed when there is no supported code", async () => {
    const root = await repo({ "main.go": "package main\n" });
    const result = await analyzeDirectory(root);
    expect(result.stats.files).toBe(0);
    expect(result.coverage.unsupported).toEqual([{ ext: "go", count: 1 }]);
    expect(buildOverview(result).summary).toContain("nothing was analysed");
    expect(buildOverview(result).summary).not.toMatch(/safe/i);
  });
});

async function diff(before: Record<string, string>, after: Record<string, string>) {
  const base = await analyzeDirectory(await repo(before));
  const head = await analyzeDirectory(await repo(after));
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((p) => before[p] !== after[p]);
  return { base, head, ...diffGraphs(base.graph, head.graph, changed) };
}

const caller = "import { greet } from './greet';\nexport const run = () => greet('a');\n";
const greet = (signature: string, body = "return name;") =>
  `export function greet(${signature}): string {\n  ${body}\n}\n`;

describe("pull request changes", () => {
  const files = (source: string) => ({ "greet.ts": source, "run.ts": caller });

  it("treats a new optional parameter as a logic change, so callers are not 'must update'", async () => {
    const { base, targets } = await diff(files(greet("name: string")), files(greet("name: string, loud?: boolean")));
    expect(targets).toEqual([{ nodeId: "sym:greet.ts#greet", changeType: "logic", exact: true }]);
    const report = computeImpact(base.graph, targets);
    expect(report.affected.filter((i) => i.tier === "must_update")).toEqual([]);
  });

  it("treats a new required parameter as a signature change", async () => {
    const { targets } = await diff(files(greet("name: string")), files(greet("name: string, loud: boolean")));
    expect(targets[0].changeType).toBe("signature");
  });

  it("ignores comment-only edits", async () => {
    const { targets } = await diff(files(greet("name: string")), files(`// hello\n${greet("name: string")}`));
    expect(targets).toEqual([]);
  });

  it("spots a rename and a deletion", async () => {
    const renamed = await diff(files(greet("name: string")), files(greet("name: string").replace("greet", "welcome")));
    expect(renamed.targets).toContainEqual({ nodeId: "sym:greet.ts#greet", changeType: "rename", exact: true });
    const deleted = await diff(files(greet("name: string")), files("export const other = 1;\n"));
    expect(deleted.targets).toContainEqual({ nodeId: "sym:greet.ts#greet", changeType: "delete", exact: true });
  });

  it("compares Python parameters the same way", async () => {
    const py = (signature: string) => ({ "greet.py": `def greet(${signature}):\n    return name\n` });
    expect((await diff(py("name"), py("name, loud=False"))).targets[0].changeType).toBe("logic");
    expect((await diff(py("name"), py("name, loud"))).targets[0].changeType).toBe("signature");
  });
});
