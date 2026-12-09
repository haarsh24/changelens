import type { GraphBuilder } from "./builder";

/** An HTTP request made by client code, linked to routes once every file is read. */
export interface ClientCall {
  from: string;
  method: string;
  path: string;
  /** No interpolation anywhere in the URL. */
  literal: boolean;
  file: string;
  line: number;
}

export interface Context {
  graph: GraphBuilder;
  clientCalls: ClientCall[];
  imports: { total: number; resolved: number };
  parseErrors: string[];
  /** npm, PyPI and Maven versions declared in manifests. */
  versions: Map<string, string>;
}

export function addPackage(ctx: Context, ecosystem: "npm" | "pypi" | "maven", name: string, from: string, file: string, line: number) {
  const id = `pkg:${ecosystem}:${name}`;
  ctx.graph.addNode({ id, kind: "package", name, path: null, line: null, version: ctx.versions.get(`${ecosystem}:${name}`) });
  ctx.graph.addEdge({ from, to: id, kind: "uses_package", file, line });
}

export function addEnv(ctx: Context, name: string, from: string, file: string, line: number) {
  const id = `env:${name}`;
  ctx.graph.addNode({ id, kind: "env", name, path: null, line: null });
  ctx.graph.addEdge({ from, to: id, kind: "uses_env", file, line });
}
