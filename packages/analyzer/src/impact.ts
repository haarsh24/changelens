/** What a change affects. Pure: graph in, report out. No I/O, no AI. */
import {
  LIMITS,
  plural,
  type AffectedItem,
  type ChangeType,
  type CoChange,
  type Confidence,
  type Coverage,
  type Graph,
  type GraphEdge,
  type GraphNode,
  type ImpactReport,
  type NodeSummary,
  type PathStep,
  type Risk,
  type Target,
  type Tier,
} from "@changelens/shared";

const TIER_RANK: Record<Tier, number> = { check: 1, likely: 2, must_update: 3 };
const CONFIDENCE_RANK: Record<Confidence, number> = { possible: 1, likely: 2, certain: 3 };

function tierAt(change: ChangeType, steps: number): Tier | null {
  if (change === "logic") return steps === 1 ? "likely" : "check";
  if (change === "rename") return steps === 1 ? "must_update" : null;
  return steps === 1 ? "must_update" : steps === 2 ? "likely" : "check";
}

/** A path is only as trustworthy as its weakest link. */
function capped(tier: Tier, confidence: Confidence): Tier {
  if (confidence === "possible") return "check";
  if (confidence === "likely" && tier === "must_update") return "likely";
  return tier;
}

const isFile = (node: GraphNode | undefined) => node?.kind === "file" || node?.kind === "test";

export function indexGraph(graph: Graph) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, GraphEdge[]>();
  const outgoing = new Map<string, GraphEdge[]>();
  const children = new Map<string, GraphNode[]>();
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const edge of graph.edges) {
    push(incoming, edge.to, edge);
    push(outgoing, edge.from, edge);
  }
  for (const node of graph.nodes) if (node.parentId) push(children, node.parentId, node);
  return { nodes, incoming, outgoing, children };
}

type Index = ReturnType<typeof indexGraph>;

/** Choosing a file or class means choosing its members. */
function expand(index: Index, target: Target): string[] {
  const node = index.nodes.get(target.nodeId);
  if (!node) return [];
  if (target.exact) return [node.id];
  const ids = [node.id];
  if (isFile(node) || node.kind === "class") {
    for (const child of index.children.get(node.id) ?? []) {
      if (isFile(node) && !child.exported) continue;
      ids.push(child.id, ...(index.children.get(child.id) ?? []).map((n) => n.id));
    }
  }
  return ids;
}

interface State {
  id: string;
  steps: number;
  confidence: Confidence;
  path: PathStep[];
  viaRoute: boolean;
}

function better(a: AffectedItem, b: AffectedItem | undefined): boolean {
  if (!b) return true;
  if (TIER_RANK[a.tier] !== TIER_RANK[b.tier]) return TIER_RANK[a.tier] > TIER_RANK[b.tier];
  return a.steps < b.steps;
}

function walk(index: Index, target: Target, changed: Set<string>, found: Map<string, AffectedItem>) {
  const change = target.changeType;
  const seeds = expand(index, target);
  const queue: State[] = seeds.map((id) => ({ id, steps: 0, confidence: "certain", path: [], viaRoute: false }));
  const visited = new Map<string, State[]>();
  let truncated = false;

  const usesPrecisely = (importer: GraphNode, targetId: string) =>
    (index.incoming.get(targetId) ?? []).some(
      (e) => e.kind !== "imports" && index.nodes.get(e.from)?.path === importer.path,
    );

  for (let head = 0; head < queue.length; head++) {
    const state = queue[head];
    // Renaming a handler never reaches the people who call its route.
    if (state.viaRoute && change === "rename") continue;
    for (const edge of index.incoming.get(state.id) ?? []) {
      if (changed.has(edge.from)) continue;
      if (change === "logic" && edge.typeOnly) continue;
      const from = index.nodes.get(edge.from);
      if (!from) continue;

      let terminal = false;
      if (edge.kind === "imports" && isFile(from)) {
        const precise = edge.reexport || usesPrecisely(from, edge.to);
        if (precise) {
          // The import line only needs editing when the name goes away.
          if (change !== "rename" && change !== "delete") continue;
          terminal = true;
        }
      }

      const handledBy = edge.kind === "handled_by";
      const steps = handledBy ? Math.max(state.steps, 1) : state.steps + 1;
      const carried = handledBy ? state.steps : steps;
      if (steps > LIMITS.maxImpactSteps) {
        truncated = true;
        continue;
      }
      const base = tierAt(change, steps);
      if (!base) continue;
      const confidence =
        CONFIDENCE_RANK[edge.confidence] < CONFIDENCE_RANK[state.confidence] ? edge.confidence : state.confidence;
      const path: PathStep[] = [
        { from: edge.from, to: edge.to, kind: edge.kind, confidence: edge.confidence, file: edge.file, line: edge.line },
        ...state.path,
      ];
      const item: AffectedItem = { nodeId: edge.from, tier: capped(base, confidence), steps, source: "code", path };
      if (better(item, found.get(edge.from))) found.set(edge.from, item);
      if (terminal) continue;

      const seen = visited.get(edge.from) ?? [];
      const dominated = seen.some(
        (s) =>
          s.steps <= carried &&
          CONFIDENCE_RANK[s.confidence] >= CONFIDENCE_RANK[confidence] &&
          (!s.viaRoute || handledBy),
      );
      if (dominated) continue;
      const next: State = { id: edge.from, steps: carried, confidence, path, viaRoute: handledBy };
      seen.push(next);
      visited.set(edge.from, seen);
      queue.push(next);
    }
  }

  // Data written by the changed code is read elsewhere.
  if (change !== "rename") {
    for (const id of seeds) {
      for (const write of index.outgoing.get(id) ?? []) {
        if (write.kind !== "writes") continue;
        for (const read of index.incoming.get(write.to) ?? []) {
          if (read.kind !== "reads" || changed.has(read.from)) continue;
          const item: AffectedItem = {
            nodeId: read.from,
            tier: "check",
            steps: 1,
            source: "code",
            note: "Reads data that the changed code writes",
            path: [read, write].map(({ from, to, kind, confidence, file, line }) => ({ from, to, kind, confidence, file, line })),
          };
          if (better(item, found.get(read.from))) found.set(read.from, item);
        }
      }
    }
  }
  return truncated;
}

function testedPaths(index: Index): Set<string> {
  const reached = new Set<string>();
  const queue = [...index.nodes.values()].filter((n) => n.kind === "test").map((n) => n.id);
  const seen = new Set(queue);
  const paths = new Set<string>();
  for (let head = 0; head < queue.length; head++) {
    const node = index.nodes.get(queue[head]);
    if (node?.path) paths.add(node.path);
    for (const edge of index.outgoing.get(queue[head]) ?? []) {
      if (edge.typeOnly || seen.has(edge.to)) continue;
      // Importing a name is not the same as exercising it.
      if (edge.kind === "imports" && !isFile(index.nodes.get(edge.to))) continue;
      seen.add(edge.to);
      reached.add(edge.to);
      queue.push(edge.to);
    }
  }
  return paths;
}

const unique = <T>(values: T[]) => [...new Set(values)];

function pathsOf(index: Index, items: AffectedItem[]): string[] {
  return unique(items.map((i) => index.nodes.get(i.nodeId)?.path).filter((p): p is string => !!p));
}

const KIND_WORDS: Partial<Record<GraphNode["kind"], string>> = { route: "API route", model: "data model", page: "page" };

function assessRisk(index: Index, targets: Target[], code: AffectedItem[], untested: string[]): Risk {
  const high: string[] = [];
  const medium: string[] = [];
  const files = pathsOf(index, code.filter((i) => i.tier !== "check")).length;

  for (const target of targets) {
    const kind = index.nodes.get(target.nodeId)?.kind;
    if (kind === "route" || kind === "model") high.push(`The changed item is an ${kind === "route" ? "API route" : "data model"}`.replace("an data", "a data"));
  }
  const mustKinds = unique(
    code.filter((i) => i.tier === "must_update").map((i) => index.nodes.get(i.nodeId)?.kind),
  );
  if (mustKinds.includes("route")) high.push("An API route must be updated");
  if (mustKinds.includes("model")) high.push("A data model must be updated");
  if (files > 20) high.push(`${files} files are affected`);
  else if (files >= 6) medium.push(`${files} files are affected`);

  for (const kind of ["route", "page"] as const) {
    const count = code.filter((i) => index.nodes.get(i.nodeId)?.kind === kind).length;
    if (count) medium.push(`Reaches ${plural(count, KIND_WORDS[kind]!)}`);
  }
  if (untested.length && code.length) medium.push(`${plural(untested.length, "affected file")} with no test`);

  if (high.length) return { level: "high", reasons: unique([...high, ...medium]) };
  if (medium.length) return { level: "medium", reasons: medium };
  // Items to merely check do not count towards the file limit, so say what was counted.
  const counted = files ? `${plural(files, "file")} changed or likely affected` : "Nothing certain or likely is affected";
  return {
    level: "low",
    reasons: code.length ? [counted, "No API routes or pages reached"] : ["No dependents found"],
  };
}

function writeVerdict(index: Index, targets: Target[], code: AffectedItem[]): string {
  const [first] = targets;
  const node = index.nodes.get(first.nodeId);
  const name = targets.length === 1 ? `\`${node?.name ?? first.nodeId}\`` : `these ${targets.length} items`;
  if (!code.length) return `No dependents found for ${name}. Dynamic use may not be visible.`;

  const change = targets.every((t) => t.changeType === first.changeType) ? first.changeType : "signature";
  const isPackage = node?.kind === "package";
  const verb =
    targets.length > 1
      ? "Changing"
      : {
          logic: isPackage ? "Upgrading" : "Editing",
          signature: "Changing the signature of",
          rename: "Renaming",
          delete: isPackage ? "Removing" : "Deleting",
        }[change];

  const must = pathsOf(index, code.filter((i) => i.tier === "must_update"));
  const likely = pathsOf(index, code.filter((i) => i.tier === "likely"));
  const rest = pathsOf(index, code.filter((i) => i.tier !== "must_update")).filter((p) => !must.includes(p));

  if (must.length) {
    const more = rest.length ? ` ${rest.length} more may be affected.` : "";
    return `${verb} ${name} requires changes in ${plural(must.length, "file")}.${more}`;
  }
  if (likely.length) {
    const check = pathsOf(index, code.filter((i) => i.tier === "check")).filter((p) => !likely.includes(p));
    const more = check.length ? ` ${check.length} more worth checking.` : "";
    return `${verb} ${name} likely affects ${plural(likely.length, "file")}.${more}`;
  }
  return `${verb} ${name} has no certain effects. ${plural(rest.length, "file")} worth checking.`;
}

export function summarize(node: GraphNode): NodeSummary {
  return { id: node.id, kind: node.kind, name: node.name, path: node.path, line: node.line };
}

export function computeImpact(
  graph: Graph,
  targets: Target[],
  extra: { cochanges?: CoChange[]; coverage?: Coverage; index?: Index } = {},
): ImpactReport {
  const index = extra.index ?? indexGraph(graph);
  const known = targets.filter((t) => index.nodes.has(t.nodeId));
  if (!known.length) throw new Error("That item is not part of this analysis.");

  const changed = new Set(known.flatMap((t) => expand(index, t)));
  const found = new Map<string, AffectedItem>();
  let truncated = false;
  for (const target of known) truncated = walk(index, target, changed, found) || truncated;

  const code = [...found.values()];

  // Files that history says move together with the change.
  const changedPaths = new Set([...changed].map((id) => index.nodes.get(id)?.path).filter(Boolean) as string[]);
  const coveredPaths = new Set([...changedPaths, ...pathsOf(index, code)]);
  const fileByPath = new Map([...index.nodes.values()].filter(isFile).map((n) => [n.path!, n.id]));
  const history: AffectedItem[] = [];
  for (const link of extra.cochanges ?? []) {
    if (!changedPaths.has(link.file) || coveredPaths.has(link.other)) continue;
    const id = fileByPath.get(link.other);
    if (!id) continue;
    coveredPaths.add(link.other);
    history.push({
      nodeId: id,
      tier: "check",
      steps: 1,
      source: "history",
      path: [],
      note: `Changed together in ${plural(link.count, "commit")} (from history, not code)`,
    });
  }

  const affected = [...code, ...history].sort(
    (a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || a.steps - b.steps || a.nodeId.localeCompare(b.nodeId),
  );

  const involved = [...code.map((i) => index.nodes.get(i.nodeId)!), ...[...changed].map((id) => index.nodes.get(id)!)];
  const testsToRun = unique(involved.filter((n) => n.kind === "test").map((n) => n.path!)).sort();
  const tested = testedPaths(index);
  const noTestsCover = unique(
    involved
      .filter((n) => n.kind !== "test" && n.kind !== "model" && n.path && !tested.has(n.path))
      .map((n) => n.path!),
  ).sort();

  const blindSpots: string[] = [];
  const coverage = extra.coverage;
  if (coverage) {
    const missing = coverage.importsTotal - coverage.importsResolved;
    if (missing) blindSpots.push(`${plural(missing, "import")} could not be resolved.`);
    if (coverage.unsupported.length) {
      const total = coverage.unsupported.reduce((sum, u) => sum + u.count, 0);
      blindSpots.push(`${plural(total, "file")} not analysed (${coverage.unsupported.map((u) => `.${u.ext}`).join(", ")}).`);
    }
    if (coverage.noHistory) {
      blindSpots.push("Change history was not read, so files that usually change together are not listed.");
    }
    if (coverage.parseErrors.length) {
      blindSpots.push(`${plural(coverage.parseErrors.length, "file")} with syntax errors may be incomplete.`);
    }
  }
  if (code.some((i) => i.path.some((p) => p.confidence === "possible"))) {
    blindSpots.push("Some links are guesses, matched by name or URL pattern.");
  }
  if (![...index.nodes.values()].some((n) => n.kind === "test")) blindSpots.push("No tests found in this repository.");
  if (truncated) blindSpots.push(`Effects more than ${LIMITS.maxImpactSteps} steps away are not listed.`);
  blindSpots.push("Reflection, string-based lookups and callers outside this repository are not visible.");

  const nodes: Record<string, NodeSummary> = {};
  const mention = (id: string) => {
    const node = index.nodes.get(id);
    if (node) nodes[id] = summarize(node);
  };
  known.forEach((t) => mention(t.nodeId));
  for (const item of affected) {
    mention(item.nodeId);
    for (const step of item.path) {
      mention(step.from);
      mention(step.to);
    }
  }

  return {
    targets: known,
    verdict: writeVerdict(index, known, code),
    risk: assessRisk(index, known, code, noTestsCover),
    affected,
    testsToRun,
    noTestsCover,
    blindSpots,
    nodes,
  };
}
