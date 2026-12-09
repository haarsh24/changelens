import { posix } from "node:path";
import ts from "typescript";
import { hash } from "../builder";
import type { Context } from "../context";
import { readPackageManifests, readPathConfigs } from "../manifests";
import { addPage, addRoute } from "../routes";
import type { SourceFile } from "../scan";
import { collectDeclarations, type Declarations, lineOf } from "./declarations";
import { linkFile } from "./links";
import { createProgram } from "./program";
import { createResolver } from "./resolve";
import { createLookup } from "./symbols";

type Parsed = { path: string; sf: ts.SourceFile; isTest: boolean };

function prismaModels(ctx: Context, manifests: Map<string, string>): Map<string, string> {
  const models = new Map<string, string>();
  for (const [path, text] of manifests) {
    if (!path.endsWith(".prisma")) continue;
    for (const match of text.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
      const [, name, body] = match;
      const id = `model:${name}`;
      const line = text.slice(0, match.index).split("\n").length;
      const shape = hash(body.replace(/\s+/g, " "));
      ctx.graph.addNode({ id, kind: "model", name, path, line, sigHash: shape, bodyHash: shape });
      models.set(name[0].toLowerCase() + name.slice(1), id);
    }
  }
  return models;
}

const NEXT_VERBS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

function urlFromFolders(folders: string[]): string {
  return (
    "/" +
    folders
      .filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@") && s !== "index")
      .map((s) => (/^\[{1,2}\.\.\./.test(s) ? "*" : s.replace(/^\[(.+)\]$/, ":$1")))
      .join("/")
  );
}

function nextRoutes(
  ctx: Context,
  files: Parsed[],
  nextDirs: string[],
  checker: ts.TypeChecker,
  declarations: Declarations,
) {
  for (const { path, sf, isTest } of files) {
    if (isTest) continue;
    const root = nextDirs.find((dir) => dir === "" || path.startsWith(`${dir}/`));
    if (root === undefined) continue;
    const relative = root ? path.slice(root.length + 1) : path;
    const match = /^(?:src\/)?(app|pages)\/(.*)\.(?:tsx|ts|jsx|js)$/.exec(relative);
    if (!match) continue;
    const [, router, rest] = match;
    const segments = rest.split("/");
    const name = posix.basename(rest);
    const moduleSymbol = checker.getSymbolAtLocation(sf);
    const exported = (key: string) => {
      let symbol = moduleSymbol?.exports?.get(ts.escapeLeadingUnderscores(key));
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      for (const declaration of symbol?.declarations ?? []) {
        const id =
          declarations.ids.get(declaration) ??
          (ts.isExportAssignment(declaration) && ts.isIdentifier(declaration.expression)
            ? declarations.ids.get(checker.getSymbolAtLocation(declaration.expression)?.valueDeclaration as ts.Node)
            : undefined);
        if (id) return { id, line: lineOf(declaration, sf) };
      }
      return null;
    };

    if (router === "app") {
      const url = urlFromFolders(segments.slice(0, -1));
      if (name === "route") {
        for (const verb of NEXT_VERBS) {
          const handler = exported(verb);
          if (handler) addRoute(ctx, verb, url, handler.id, path, handler.line);
        }
      } else if (name === "page") {
        const handler = exported("default");
        if (handler) addPage(ctx, url, handler.id, path, handler.line);
      }
    } else if (!name.startsWith("_")) {
      const handler = exported("default");
      if (!handler) continue;
      const url = urlFromFolders(segments);
      if (segments[0] === "api") addRoute(ctx, "ANY", url, handler.id, path, handler.line);
      else addPage(ctx, url, handler.id, path, handler.line);
    }
  }
}

function expressRoutes(ctx: Context, declarations: Declarations, lookup: ReturnType<typeof createLookup>) {
  const mounted = new Map<string, { parent: string | null; prefix: string }>();
  const keyOf = (id: ts.Identifier) => lookup.fromIdentifier(id);
  for (const mount of declarations.mounts) {
    const child = keyOf(mount.child);
    if (child) mounted.set(child, { parent: keyOf(mount.parent), prefix: mount.prefix });
  }
  const prefixOf = (key: string | null) => {
    let prefix = "";
    const seen = new Set<string>();
    while (key && mounted.has(key) && !seen.has(key)) {
      seen.add(key);
      const entry: { parent: string | null; prefix: string } = mounted.get(key)!;
      prefix = entry.prefix.replace(/\/$/, "") + prefix;
      key = entry.parent;
    }
    return prefix;
  };
  for (const route of declarations.routes) {
    const handlerName = ts.isPropertyAccessExpression(route.handler) ? route.handler.name : route.handler;
    const handler = declarations.ids.get(route.handler) ?? lookup.fromIdentifier(handlerName);
    if (!handler) continue;
    addRoute(ctx, route.method, prefixOf(keyOf(route.router)) + route.path, handler, route.file, route.line);
  }
}

export async function analyzeTypeScript(
  ctx: Context,
  sources: SourceFile[],
  manifests: Map<string, string>,
  tick: () => Promise<void>,
) {
  if (!sources.length) return;
  const packages = readPackageManifests(manifests);
  const paths = new Set(sources.map((s) => s.path));
  const resolve = createResolver(paths, packages, readPathConfigs(manifests));
  const { program, checker, sourceFile } = createProgram(sources, resolve);

  const files: Parsed[] = [];
  for (const source of sources) {
    const sf = sourceFile(source.path);
    if (!sf) continue;
    if (program.getSyntacticDiagnostics(sf).length) ctx.parseErrors.push(source.path);
    files.push({ path: source.path, sf, isTest: source.isTest });
  }

  const has = (name: string) => packages.filter((p) => name in p.dependencies).map((p) => p.dir);
  const declarations = collectDeclarations(ctx, files, has("express").length > 0);

  // Mark what each module exports.
  for (const { sf } of files) {
    const moduleSymbol = checker.getSymbolAtLocation(sf);
    if (!moduleSymbol) continue;
    for (let symbol of checker.getExportsOfModule(moduleSymbol)) {
      if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      for (const declaration of symbol.declarations ?? []) {
        const id = declarations.ids.get(declaration);
        const node = id ? ctx.graph.node(id) : undefined;
        if (node) node.exported = true;
      }
    }
  }
  for (const exports of declarations.commonExports.values()) {
    for (const id of exports.values()) {
      const node = ctx.graph.node(id);
      if (node) node.exported = true;
    }
  }

  const lookup = createLookup(checker, declarations, resolve, sourceFile);
  const models = prismaModels(ctx, manifests);
  const input = { ctx, declarations, lookup, checker, resolve, paths, prismaModels: models };

  let done = 0;
  for (const file of files) {
    linkFile(input, file.path, file.sf, file.isTest);
    if (++done % 50 === 0) await tick();
  }

  nextRoutes(ctx, files, has("next").sort((a, b) => b.length - a.length), checker, declarations);
  expressRoutes(ctx, declarations, lookup);
}
