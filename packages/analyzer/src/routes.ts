import type { Context } from "./context";

/** `/users/{id}`, `/users/<int:id>` and `/users/[id]` all become `/users/:id`. */
export function normalizeRoutePath(path: string): string {
  const cleaned = path
    .replace(/\{([^}/]+)\}/g, ":$1")
    .replace(/<(?:[^:<>/]+:)?([^<>/]+)>/g, ":$1")
    .replace(/\/{2,}/g, "/");
  const withSlash = cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : "/";
}

export function addRoute(
  ctx: Context,
  method: string,
  path: string,
  handler: string,
  file: string,
  line: number,
) {
  const url = normalizeRoutePath(path);
  const id = `route:${method} ${url}`;
  ctx.graph.addNode({ id, kind: "route", name: `${method} ${url}`, path: file, line });
  ctx.graph.addEdge({ from: id, to: handler, kind: "handled_by", file, line });
}

export function addPage(ctx: Context, path: string, handler: string, file: string, line: number) {
  const url = normalizeRoutePath(path);
  const id = `page:${url}`;
  ctx.graph.addNode({ id, kind: "page", name: url, path: file, line });
  ctx.graph.addEdge({ from: id, to: handler, kind: "handled_by", file, line });
}

const segments = (path: string) => path.split("/").filter(Boolean);
const isParam = (segment: string) => segment.startsWith(":");

function matches(route: string, client: string): boolean {
  const r = segments(route);
  const c = segments(client);
  const wildcard = r.at(-1) === "*";
  if (wildcard ? c.length < r.length - 1 : r.length !== c.length) return false;
  return r.every((seg, i) => seg === "*" || isParam(seg) || seg === c[i]);
}

/** Connects client requests to routes by method and path shape. */
export function linkClientCalls(ctx: Context) {
  const routes = ctx.graph
    .allNodes()
    .filter((n) => n.kind === "route")
    .map((n) => {
      const space = n.name.indexOf(" ");
      return { id: n.id, method: n.name.slice(0, space), path: n.name.slice(space + 1) };
    });

  for (const call of ctx.clientCalls) {
    const url = normalizeRoutePath(call.path);
    let found = routes.filter((r) => (r.method === "ANY" || r.method === call.method) && matches(r.path, url));
    const exact = found.filter((r) => r.path === url && !segments(url).some(isParam));
    if (exact.length) found = exact;
    for (const route of found) {
      ctx.graph.addEdge({
        from: call.from,
        to: route.id,
        kind: "requests",
        // Only a literal URL that equals a fixed route is more than a guess.
        confidence: call.literal && exact.length ? "likely" : "possible",
        file: call.file,
        line: call.line,
      });
    }
  }
}
