/** Shapes the API returns, shared by the server routes and the screens. */
import type { Confidence, EdgeKind, ImpactReport, NodeSummary, Progress } from "@changelens/shared";

export interface RepoInfo {
  id: string;
  owner: string;
  name: string;
  label: string;
  isPrivate: boolean;
  source: "github" | "sample";
  url: string | null;
}

export interface AnalysisInfo {
  id: string;
  status: "queued" | "running" | "ready" | "failed" | "duplicate";
  sameAs: string | null;
  progress: Progress | null;
  error: string | null;
  ref: string | null;
  branch: string | null;
  sha: string | null;
  subfolder: string;
  createdAt: string;
  repo: RepoInfo;
}

export interface NodeDetails {
  node: NodeSummary & { version?: string };
  url: string | null;
  uses: NodeLink[];
  usedBy: NodeLink[];
}

export interface NodeLink {
  node: NodeSummary;
  kind: EdgeKind;
  confidence: Confidence;
  file: string;
  line: number;
}

export interface Snippet {
  lines: { n: number; text: string }[];
  url: string | null;
}

export interface AiExplanation {
  summary: string;
  whatToTest: string[];
}

export interface ReportInfo {
  id: string;
  status: "pending" | "ready" | "failed";
  stage: string | null;
  error: string | null;
  report: ImpactReport | null;
  ai: AiExplanation | null;
  createdAt: string;
  analysisId: string | null;
  prNumber: number | null;
  repo: RepoInfo;
}

export type AccessMode = "this-computer" | "password" | "open";

export interface Config {
  ai: boolean;
  github: boolean;
  user: string | null;
  installUrl: string | null;
  access: AccessMode;
}

/** Where the data is, who can reach it and where it can go. Shown on the Privacy page. */
export interface Privacy {
  access: AccessMode;
  storage: {
    kind: "embedded" | "this-computer" | "elsewhere";
    where: string;
    bytes: number;
    counts: { repos: number; analyses: number; nodes: number; edges: number; reports: number };
  };
  outbound: {
    allowed: { host: string; why: string }[];
    ai: boolean;
    observed: { host: string; requests: number; blocked: number; lastAt: string }[];
  };
  canErase: boolean;
}

export interface RepoListItem {
  repo: RepoInfo;
  aiEnabled: boolean;
  analysis: { id: string; status: AnalysisInfo["status"]; sha: string | null; createdAt: string; error: string | null } | null;
}

export interface Candidate {
  node: NodeSummary;
  changeType: ImpactReport["targets"][number]["changeType"];
  reason: string;
}
