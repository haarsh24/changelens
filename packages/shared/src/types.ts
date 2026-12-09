export const ANALYZER_VERSION = "1.0.0";

export const LIMITS = {
  maxSourceFiles: 5000,
  maxRepoBytes: 500 * 1024 * 1024,
  maxFileBytes: 1024 * 1024,
  jobTimeoutMs: 10 * 60 * 1000,
  maxGraphNodes: 150,
  maxImpactSteps: 6,
} as const;

/** The bundled example. "~" cannot appear in a GitHub name, so it never collides with a real repo. */
export const SAMPLE_REPO = { owner: "~sample", name: "shop" } as const;

export type Tier = "must_update" | "likely" | "check";
export type ChangeType = "logic" | "signature" | "rename" | "delete";
export type Confidence = "certain" | "likely" | "possible";

export type NodeKind =
  | "file"
  | "test"
  | "function"
  | "class"
  | "method"
  | "type"
  | "constant"
  | "route"
  | "page"
  | "model"
  | "env"
  | "package";

export type EdgeKind =
  | "imports"
  | "calls"
  | "references"
  | "extends"
  | "handled_by"
  | "requests"
  | "reads"
  | "writes"
  | "uses_env"
  | "tests"
  | "uses_package";

export interface GraphNode {
  id: string;
  kind: NodeKind;
  name: string;
  /** Repo-relative file path; null for packages and environment variables. */
  path: string | null;
  line: number | null;
  /** Containment (method -> class, symbol -> file). Not a dependency edge. */
  parentId?: string | null;
  exported?: boolean;
  /** Hash of the declared shape, without the name. */
  sigHash?: string;
  /** Hash of the implementation, without the name. */
  bodyHash?: string;
  /** Parameters as "name: Type"; "name?" marks an optional one. */
  params?: string[];
  returns?: string;
  version?: string;
}

/** `from` depends on `to`. */
export interface GraphEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  confidence: Confidence;
  typeOnly: boolean;
  /** An `export ... from` line. */
  reexport?: boolean;
  file: string;
  line: number;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface CoChange {
  file: string;
  other: string;
  count: number;
  ratio: number;
}

export interface Coverage {
  filesTotal: number;
  filesParsed: number;
  skipped: { reason: string; count: number }[];
  unsupported: { ext: string; count: number }[];
  importsTotal: number;
  importsResolved: number;
  parseErrors: string[];
  /** Set when the code was read without its git history. */
  noHistory?: boolean;
}

export interface Stats {
  files: number;
  symbols: number;
  routes: number;
  packages: number;
  languages: string[];
}

export interface AnalysisResult {
  graph: Graph;
  cochanges: CoChange[];
  coverage: Coverage;
  stats: Stats;
}

export type Stage = "queued" | "cloning" | "finding" | "parsing" | "linking" | "done" | "failed";

export interface Progress {
  stage: Stage;
  filesFound?: number;
  filesParsed?: number;
  links?: number;
}

export interface Target {
  nodeId: string;
  changeType: ChangeType;
  /** Do not widen a file or class to its members (used when each member is diffed itself). */
  exact?: boolean;
}

export interface PathStep {
  from: string;
  to: string;
  kind: EdgeKind;
  confidence: Confidence;
  file: string;
  line: number;
}

export interface AffectedItem {
  nodeId: string;
  tier: Tier;
  steps: number;
  source: "code" | "history";
  /** From the affected node back to the changed one. */
  path: PathStep[];
  note?: string;
  updatedInPr?: boolean;
}

export interface NodeSummary {
  id: string;
  kind: NodeKind;
  name: string;
  path: string | null;
  line: number | null;
}

export interface Risk {
  level: "low" | "medium" | "high";
  reasons: string[];
}

export interface ImpactReport {
  analysisId?: string;
  commitSha?: string;
  targets: Target[];
  verdict: string;
  risk: Risk;
  affected: AffectedItem[];
  testsToRun: string[];
  noTestsCover: string[];
  blindSpots: string[];
  /** Display details for every node the report mentions. */
  nodes: Record<string, NodeSummary>;
  pr?: { number: number; title: string; url: string; missed: number; filesChanged: number };
}

export interface Overview {
  summary: string;
  stats: Stats;
  riskiest: { node: NodeSummary; dependents: number }[];
  cycles: string[][];
  coverage: Coverage;
}

export interface ViewNode {
  id: string;
  kind: NodeKind | "folder" | "more";
  label: string;
  path: string | null;
  line: number | null;
  parent: string | null;
  files: number;
  expandable: boolean;
  inCycle: boolean;
}

export interface ViewEdge {
  from: string;
  to: string;
  count: number;
  kinds: EdgeKind[];
  typeOnly: boolean;
  possible: boolean;
  inCycle: boolean;
}

export interface GraphView {
  nodes: ViewNode[];
  edges: ViewEdge[];
  expanded: string[];
  grouped: number;
}
