import { CHANGE_LABEL, changeTypesFor, EDGE_LABEL, TIER_LABEL, type ChangeType, type GraphNode, type Tier } from "@changelens/shared";
import { analyzeDirectory, buildOverview, computeImpact } from "./index";

const USAGE = `Usage:
  changelens analyze <folder>
  changelens impact <folder> <name | path#name> [--type logic|signature|rename|delete]`;

function find(nodes: GraphNode[], query: string): GraphNode[] {
  const exact = nodes.filter((n) => n.id === query || `${n.path}#${n.name}` === query);
  if (exact.length) return exact;
  return nodes.filter((n) => n.name === query || n.path === query);
}

const where = (node: { path: string | null; line: number | null }) => (node.path ? `${node.path}:${node.line}` : "");

async function main() {
  const args = process.argv.slice(2);
  const typeFlag = args.indexOf("--type");
  const changeType = (typeFlag >= 0 ? args.splice(typeFlag, 2)[1] : "signature") as ChangeType;
  const [command, folder, query] = args;
  if (!folder || !["analyze", "impact"].includes(command) || (command === "impact" && !query)) {
    console.error(USAGE);
    process.exit(1);
  }

  const result = await analyzeDirectory(folder);

  if (command === "analyze") {
    const overview = buildOverview(result);
    console.log(overview.summary);
    console.log(
      `\nLinks: ${result.graph.edges.length} · Imports resolved: ${result.coverage.importsResolved}/${result.coverage.importsTotal}` +
        ` · Syntax errors: ${result.coverage.parseErrors.length} · Import cycles: ${overview.cycles.length}`,
    );
    for (const entry of overview.riskiest) {
      console.log(`  ${String(entry.dependents).padStart(4)}  ${entry.node.name}  ${where(entry.node)}`);
    }
    return;
  }

  const matches = find(result.graph.nodes, query);
  if (matches.length !== 1) {
    console.error(matches.length ? `"${query}" is ambiguous. Use one of:` : `Nothing named "${query}".`);
    for (const match of matches.slice(0, 20)) console.error(`  ${match.path}#${match.name} (${match.kind})`);
    process.exit(1);
  }
  const target = matches[0];
  const allowed = changeTypesFor(target.kind).map((option) => option.value);
  if (!allowed.includes(changeType)) {
    console.error(`A ${target.kind} supports: ${allowed.join(", ")}`);
    process.exit(1);
  }

  const report = computeImpact(result.graph, [{ nodeId: target.id, changeType }], {
    cochanges: result.cochanges,
    coverage: result.coverage,
  });
  console.log(`${CHANGE_LABEL[changeType]}: ${target.name} (${where(target)})`);
  console.log(`\n${report.verdict}`);
  console.log(`Risk: ${report.risk.level} — ${report.risk.reasons.join("; ")}`);
  for (const tier of ["must_update", "likely", "check"] as Tier[]) {
    const items = report.affected.filter((i) => i.tier === tier);
    if (!items.length) continue;
    console.log(`\n${TIER_LABEL[tier]}`);
    for (const item of items) {
      const node = report.nodes[item.nodeId];
      const step = item.path[0];
      const proof = step ? `${EDGE_LABEL[step.kind]} ${report.nodes[step.to]?.name} at ${step.file}:${step.line}` : item.note;
      console.log(`  ${node.name}  — ${proof}`);
    }
  }
  if (report.testsToRun.length) console.log(`\nTests to run\n  ${report.testsToRun.join("\n  ")}`);
  if (report.noTestsCover.length) console.log(`\nNo test reaches\n  ${report.noTestsCover.join("\n  ")}`);
  console.log(`\nMay be missed\n  ${report.blindSpots.join("\n  ")}`);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
