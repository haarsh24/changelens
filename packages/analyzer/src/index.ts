import { posix } from "node:path";
import type { AnalysisResult, Progress, Stats } from "@changelens/shared";
import { fileId, GraphBuilder, hash } from "./builder";
import { readCoChanges } from "./cochange";
import type { Context } from "./context";
import { analyzeJava } from "./java/index";
import { readVersions } from "./manifests";
import { analyzePython } from "./py/index";
import { linkClientCalls } from "./routes";
import { scanRepository } from "./scan";
import { analyzeTypeScript } from "./ts/index";

export { computeImpact, indexGraph, summarize } from "./impact";
export { buildOverview, findCycles } from "./overview";
export { diffGraphs } from "./diff";
export { isManifestPath, isReadPath, RepoTooLarge, ScanError } from "./scan";

export interface AnalyzeOptions {
  subfolder?: string;
  /** Lower than the usual limit on a server with little memory or time. */
  maxSourceFiles?: number;
  onProgress?: (progress: Progress) => void;
}

const SYMBOLS = new Set(["function", "class", "method", "type", "constant", "model"]);

/** Reads a checkout and maps it. Parses only; nothing in the repository is executed. */
export async function analyzeDirectory(root: string, options: AnalyzeOptions = {}): Promise<AnalysisResult> {
  const report = options.onProgress ?? (() => {});
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

  report({ stage: "finding" });
  const scan = await scanRepository(root, options.subfolder, options.maxSourceFiles);
  report({ stage: "parsing", filesFound: scan.sources.length });
  await tick();

  const ctx: Context = {
    graph: new GraphBuilder(),
    clientCalls: [],
    imports: { total: 0, resolved: 0 },
    parseErrors: [],
    versions: readVersions(scan.manifests),
  };
  for (const source of scan.sources) {
    ctx.graph.addNode({
      id: fileId(source.path),
      kind: source.isTest ? "test" : "file",
      name: posix.basename(source.path),
      path: source.path,
      line: 1,
      // Python and Java fill this in once they have read the file.
      bodyHash: source.language === "py" || source.language === "java" ? undefined : hash(""),
    });
  }

  const scripts = scan.sources.filter((s) => s.language === "ts" || s.language === "js");
  const python = scan.sources.filter((s) => s.language === "py");
  const java = scan.sources.filter((s) => s.language === "java");
  await analyzeTypeScript(ctx, scripts, scan.manifests, tick);
  report({ stage: "parsing", filesFound: scan.sources.length, filesParsed: scripts.length });
  await analyzePython(ctx, python, tick);
  await analyzeJava(ctx, java, tick);

  report({ stage: "linking", filesFound: scan.sources.length, filesParsed: scan.sources.length });
  await tick();
  linkClientCalls(ctx);
  const graph = ctx.graph.build();
  const cochanges = await readCoChanges(root, new Set(scan.sources.map((s) => s.path)));

  const languages: string[] = [];
  if (scan.sources.some((s) => s.language === "ts")) languages.push("TypeScript");
  if (scan.sources.some((s) => s.language === "js")) languages.push("JavaScript");
  if (python.length) languages.push("Python");
  if (java.length) languages.push("Java");

  const stats: Stats = {
    files: scan.sources.length,
    symbols: graph.nodes.filter((n) => SYMBOLS.has(n.kind)).length,
    routes: graph.nodes.filter((n) => n.kind === "route").length,
    packages: graph.nodes.filter((n) => n.kind === "package").length,
    languages,
  };
  const entries = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1]);

  report({ stage: "done", filesFound: stats.files, filesParsed: stats.files, links: graph.edges.length });
  return {
    graph,
    cochanges,
    stats,
    coverage: {
      filesTotal: scan.totalFiles,
      filesParsed: scan.sources.length,
      skipped: entries(scan.skipped).map(([reason, count]) => ({ reason, count })),
      unsupported: entries(scan.unsupported).map(([ext, count]) => ({ ext, count })),
      importsTotal: ctx.imports.total,
      importsResolved: ctx.imports.resolved,
      parseErrors: ctx.parseErrors.sort(),
    },
  };
}
