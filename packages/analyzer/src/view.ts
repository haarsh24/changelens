/** The dependency graph as shown on screen: folders that open into files, then symbols. */
import { LIMITS, type EdgeKind, type Graph, type GraphNode, type GraphView, type ViewEdge, type ViewNode } from "@changelens/shared";

export interface ViewOptions {
  /** Container ids that are open. Undefined opens any lone folder, so the first view is useful. */
  expanded?: string[];
  packages?: boolean;
  tests?: boolean;
}

const PACKAGES = "folder:~packages";
const ENV = "folder:~env";

const isFile = (n: GraphNode) => n.kind === "file" || n.kind === "test";

export function buildView(graph: Graph, cycles: string[][], options: ViewOptions = {}): GraphView {
  const withTests = options.tests ?? true;
  const withPackages = options.packages ?? false;
  const files = new Map(graph.nodes.filter(isFile).map((n) => [n.path!, n]));
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  /** From the outermost container down to the node itself. */
  const chains = new Map<string, string[]>();
  const parentOf = new Map<string, string | null>();
  const fileCount = new Map<string, Set<string>>();
  const hasSymbols = new Set<string>();
  for (const node of graph.nodes) {
    let chain: string[];
    if (!node.path) {
      if (!withPackages) continue;
      chain = [node.kind === "env" ? ENV : PACKAGES, node.id];
    } else {
      const file = files.get(node.path);
      if (!withTests && file?.kind === "test") continue;
      const parts = node.path.split("/").slice(0, -1);
      chain = parts.map((_, i) => `folder:${parts.slice(0, i + 1).join("/")}`);
      if (file) chain.push(file.id);
      if (!file || node.id !== file.id) chain.push(node.id);
      if (file && node.id !== file.id) hasSymbols.add(file.id);
    }
    chains.set(node.id, chain);
    chain.forEach((id, i) => {
      parentOf.set(id, i ? chain[i - 1] : null);
      if (node.path) {
        if (!fileCount.has(id)) fileCount.set(id, new Set());
        fileCount.get(id)!.add(node.path);
      }
    });
  }

  const childrenOf = new Map<string | null, Set<string>>();
  for (const [id, parent] of parentOf) {
    if (!childrenOf.has(parent)) childrenOf.set(parent, new Set());
    childrenOf.get(parent)!.add(id);
  }

  let expanded: Set<string>;
  if (options.expanded) {
    expanded = new Set(options.expanded.filter((id) => parentOf.has(id)));
  } else {
    // With fewer than four boxes there is nothing to see, so open the biggest folder that holds folders.
    expanded = new Set();
    let level = [...(childrenOf.get(null) ?? [])].filter((id) => id !== PACKAGES && id !== ENV);
    while (level.length < 4) {
      const folders = level.filter((id) => id.startsWith("folder:"));
      const holdsFolders = (id: string) => [...(childrenOf.get(id) ?? [])].some((c) => c.startsWith("folder:"));
      const next = folders
        .filter((id) => level.length === 1 || holdsFolders(id))
        .sort((a, b) => (fileCount.get(b)?.size ?? 0) - (fileCount.get(a)?.size ?? 0))[0];
      if (!next) break;
      expanded.add(next);
      level = level.filter((id) => id !== next).concat([...(childrenOf.get(next) ?? [])]);
    }
  }

  const representative = (nodeId: string): string | null => {
    const chain = chains.get(nodeId);
    if (!chain) return null;
    return chain.find((id) => !expanded.has(id)) ?? chain[chain.length - 1];
  };

  const cycleOf = new Map<string, number>();
  cycles.forEach((group, i) => group.forEach((path) => cycleOf.set(path, i)));

  const symbolUses = new Set<string>();
  for (const edge of graph.edges) {
    const from = byId.get(edge.from);
    if (from?.path && !isFile(from) && edge.kind !== "imports") symbolUses.add(`${from.path}>${edge.to}`);
  }

  const links = new Map<string, ViewEdge & { kindSet: Set<EdgeKind> }>();
  for (const edge of graph.edges) {
    const from = representative(edge.from);
    const to = representative(edge.to);
    if (!from || !to || from === to) continue;
    // An open file's import lines would only repeat what its symbols already show.
    if (edge.kind === "imports" && expanded.has(edge.from) && symbolUses.has(`${byId.get(edge.from)?.path}>${edge.to}`)) {
      continue;
    }
    const a = byId.get(edge.from)?.path;
    const b = byId.get(edge.to)?.path;
    const inCycle = !!a && !!b && a !== b && cycleOf.has(a) && cycleOf.get(a) === cycleOf.get(b) && !edge.typeOnly;
    const key = `${from}\n${to}`;
    let link = links.get(key);
    if (!link) {
      link = { from, to, count: 0, kinds: [], kindSet: new Set(), typeOnly: true, possible: true, inCycle: false };
      links.set(key, link);
    }
    link.count++;
    link.kindSet.add(edge.kind);
    link.typeOnly &&= edge.typeOnly;
    link.possible &&= edge.confidence === "possible";
    link.inCycle ||= inCycle;
  }

  // Everything at the open level, including items with no links.
  const visible = new Set<string>();
  for (const nodeId of chains.keys()) {
    const node = byId.get(nodeId)!;
    const rep = representative(nodeId)!;
    // An open file appears as itself only when its module code has links of its own.
    if (isFile(node) && expanded.has(node.id)) continue;
    visible.add(rep);
  }
  for (const link of links.values()) {
    visible.add(link.from);
    visible.add(link.to);
  }

  const degree = new Map<string, number>();
  for (const link of links.values()) {
    degree.set(link.from, (degree.get(link.from) ?? 0) + link.count);
    degree.set(link.to, (degree.get(link.to) ?? 0) + link.count);
  }

  const describe = (id: string): ViewNode => {
    const parent = parentOf.get(id) ?? null;
    const count = fileCount.get(id)?.size ?? 0;
    if (id.startsWith("folder:")) {
      const path = id.slice("folder:".length);
      const label = id === PACKAGES ? "Packages" : id === ENV ? "Environment" : `${path.split("/").pop()}/`;
      return { id, kind: "folder", label, path: path.startsWith("~") ? null : path, line: null, parent, files: count, expandable: true, inCycle: false };
    }
    const node = byId.get(id)!;
    const moduleCode = isFile(node) && expanded.has(id);
    return {
      id,
      kind: node.kind,
      label: moduleCode ? `${node.name} (module code)` : node.name,
      path: node.path,
      line: node.line,
      parent,
      files: isFile(node) ? 1 : 0,
      expandable: isFile(node) && !moduleCode && hasSymbols.has(id),
      inCycle: false,
    };
  };

  let shown = [...visible].sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0) || a.localeCompare(b));
  let grouped = 0;
  const folded = new Set<string>();
  if (shown.length > LIMITS.maxGraphNodes) {
    for (const id of shown.slice(LIMITS.maxGraphNodes - 1)) folded.add(id);
    grouped = folded.size;
    shown = shown.slice(0, LIMITS.maxGraphNodes - 1);
  }

  const MORE = "more:rest";
  const edges = new Map<string, ViewEdge>();
  for (const { kindSet, ...link } of links.values()) {
    const from = folded.has(link.from) ? MORE : link.from;
    const to = folded.has(link.to) ? MORE : link.to;
    if (from === to) continue;
    const key = `${from}\n${to}`;
    const existing = edges.get(key);
    if (!existing) edges.set(key, { ...link, from, to, kinds: [...kindSet] });
    else {
      existing.count += link.count;
      existing.kinds = [...new Set([...existing.kinds, ...kindSet])];
      existing.typeOnly &&= link.typeOnly;
      existing.possible &&= link.possible;
      existing.inCycle ||= link.inCycle;
    }
  }

  const nodes = shown.map(describe);
  if (grouped) {
    nodes.push({ id: MORE, kind: "more", label: `${grouped} more, less connected`, path: null, line: null, parent: null, files: 0, expandable: false, inCycle: false });
  }
  const cyclic = new Set([...edges.values()].filter((e) => e.inCycle).flatMap((e) => [e.from, e.to]));
  for (const node of nodes) node.inCycle = cyclic.has(node.id);

  return {
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...edges.values()],
    expanded: [...expanded],
    grouped,
  };
}
