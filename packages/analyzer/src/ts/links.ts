import { posix } from "node:path";
import ts from "typescript";
import type { EdgeKind } from "@changelens/shared";
import { fileId } from "../builder";
import { addEnv, addPackage, type Context } from "../context";
import { joinPath } from "../manifests";
import { type Declarations, lineOf, requireSpecifier } from "./declarations";
import { httpCall, prismaUse } from "./clients";
import type { Resolution } from "./resolve";
import type { createLookup } from "./symbols";

/** Method names too common to be matched by name alone. */
const COMMON = new Set([
  "get", "set", "post", "put", "delete", "then", "catch", "map", "filter", "reduce", "forEach", "push", "add",
  "json", "text", "send", "use", "on", "emit", "find", "create", "update", "remove", "run", "start", "stop",
  "init", "close", "open", "read", "write", "log", "error", "warn", "info", "toString", "valueOf", "join",
  "split", "replace", "includes", "keys", "values", "entries", "call", "apply", "bind", "end", "next",
]);

export interface LinkInput {
  ctx: Context;
  declarations: Declarations;
  lookup: ReturnType<typeof createLookup>;
  checker: ts.TypeChecker;
  resolve: (specifier: string, from: string) => Resolution;
  paths: Set<string>;
  prismaModels: Map<string, string>;
}

function isDeclarationName(id: ts.Node): boolean {
  const p = id.parent;
  if (!p) return false;
  if (ts.isShorthandPropertyAssignment(p)) return false;
  if (ts.isBindingElement(p) && p.propertyName === id) return true;
  return (
    (ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isVariableDeclaration(p) ||
      ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertyAssignment(p) ||
      ts.isParameter(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p) ||
      ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isEnumDeclaration(p) ||
      ts.isBindingElement(p) || ts.isFunctionExpression(p) || ts.isClassExpression(p) ||
      ts.isEnumMember(p) || ts.isTypeParameterDeclaration(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p)) &&
    p.name === id
  );
}

/** How an identifier is used, and whether that use exists only for the type checker. */
function usage(id: ts.Identifier): { kind: EdgeKind; typeOnly: boolean } {
  const outer: ts.Node = ts.isPropertyAccessExpression(id.parent) && id.parent.name === id ? id.parent : id;
  const parent = outer.parent;
  if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === outer) {
    return { kind: "calls", typeOnly: false };
  }
  if ((ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent)) && parent.tagName === outer) {
    return { kind: "calls", typeOnly: false };
  }
  for (let node: ts.Node = id; node.parent; node = node.parent) {
    if (ts.isHeritageClause(node)) {
      const typeOnly = node.token === ts.SyntaxKind.ImplementsKeyword || ts.isInterfaceDeclaration(node.parent);
      return { kind: "extends", typeOnly };
    }
    if (ts.isStatement(node)) break;
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return { kind: "references", typeOnly: true };
  }
  return { kind: "references", typeOnly: false };
}

export function linkFile(input: LinkInput, path: string, sf: ts.SourceFile, isTest: boolean) {
  const { ctx, declarations, lookup, checker, resolve, paths } = input;
  const file = fileId(path);

  const count = (found: Resolution) => {
    if (found.kind === "asset") return;
    ctx.imports.total++;
    if (found.kind !== "missing") ctx.imports.resolved++;
  };

  const importEdge = (from: string, to: string, node: ts.Node, over: { typeOnly?: boolean; reexport?: boolean; confidence?: "possible" } = {}) =>
    ctx.graph.addEdge({ from, to, kind: "imports", file: path, line: lineOf(node, sf), ...over });

  function importOf(specifier: string, node: ts.Node, from: string): string | null {
    const found = resolve(specifier, path);
    count(found);
    if (found.kind === "package") addPackage(ctx, "npm", found.name, file, path, lineOf(node, sf));
    return found.kind === "file" ? fileId(found.path) : null;
  }

  function named(name: ts.Node, fallback: string, node: ts.Node, over: { typeOnly?: boolean; reexport?: boolean }) {
    const id = lookup.fromIdentifier(name);
    const typeOnly = over.typeOnly || (id !== null && ctx.graph.node(id)?.kind === "type");
    importEdge(file, id ?? fallback, node, { ...over, typeOnly });
  }

  function staticImport(node: ts.ImportDeclaration) {
    const target = importOf((node.moduleSpecifier as ts.StringLiteral).text, node, file);
    if (!target) return;
    const clause = node.importClause;
    if (!clause) return importEdge(file, target, node);
    const typeOnly = clause.phaseModifier === ts.SyntaxKind.TypeKeyword;
    if (clause.name) named(clause.name, target, node, { typeOnly });
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) importEdge(file, target, node, { typeOnly });
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) named(element.name, target, node, { typeOnly: typeOnly || element.isTypeOnly });
    }
  }

  function reexport(node: ts.ExportDeclaration) {
    const target = importOf((node.moduleSpecifier as ts.StringLiteral).text, node, file);
    if (!target) return;
    const clause = node.exportClause;
    if (!clause || !ts.isNamedExports(clause)) return importEdge(file, target, node, { reexport: true });
    for (const element of clause.elements) {
      named(element.propertyName ?? element.name, target, node, { reexport: true, typeOnly: node.isTypeOnly });
    }
  }

  function dynamicImport(call: ts.CallExpression, from: string) {
    const arg = call.arguments[0];
    if (!arg) return;
    if (ts.isStringLiteralLike(arg)) {
      const target = importOf(arg.text, call, from);
      if (!target) return;
      const holder = ts.isAwaitExpression(call.parent) ? call.parent.parent : call.parent;
      // `const { a } = require("./x")` names exactly what it needs.
      if (ts.isVariableDeclaration(holder) && ts.isObjectBindingPattern(holder.name)) {
        for (const element of holder.name.elements) named(element.name, target, call, {});
      } else {
        importEdge(from, target, call);
      }
      return;
    }
    if (ts.isTemplateExpression(arg) && arg.head.text.startsWith(".")) {
      const dir = posix.dirname(path);
      const head = joinPath(dir === "." ? "" : dir, arg.head.text).replace(/\/$/, "");
      const prefix = arg.head.text.endsWith("/") ? `${head}/` : head;
      const matches = [...paths].filter((p) => p.startsWith(prefix) && p !== path).slice(0, 25);
      ctx.imports.total++;
      if (matches.length) ctx.imports.resolved++;
      for (const match of matches) importEdge(from, fileId(match), call, { confidence: "possible" });
    }
  }

  const isAncestor = (candidate: string, of: string) => {
    for (let id: string | null | undefined = of; id; id = ctx.graph.node(id)?.parentId) {
      if (id === candidate) return true;
    }
    return false;
  };

  function reference(id: ts.Identifier, from: string) {
    if (isDeclarationName(id)) return;
    const target = lookup.fromIdentifier(id);
    const line = lineOf(id, sf);
    if (target) {
      if (isAncestor(target, from)) return;
      const use = usage(id);
      ctx.graph.addEdge({
        from,
        to: target,
        kind: isTest ? "tests" : use.kind,
        typeOnly: use.typeOnly || ctx.graph.node(target)?.kind === "type",
        file: path,
        line,
      });
      return;
    }
    // Untyped receiver: fall back to the method name, and say how sure we are.
    const access = id.parent;
    if (!ts.isPropertyAccessExpression(access) || access.name !== id) return;
    if (!ts.isCallExpression(access.parent) || access.parent.expression !== access) return;
    if (COMMON.has(id.text) || lookup.symbolAt(id)) return;
    const candidates = declarations.methodsByName.get(id.text) ?? [];
    if (!candidates.length || candidates.length > 3) return;
    if (!(checker.getTypeAtLocation(access.expression).flags & ts.TypeFlags.Any)) return;
    for (const candidate of candidates) {
      ctx.graph.addEdge({
        from,
        to: candidate,
        kind: isTest ? "tests" : "calls",
        confidence: candidates.length === 1 ? "likely" : "possible",
        file: path,
        line,
      });
    }
  }

  function envName(node: ts.Node): string | null {
    const isEnv = (e: ts.Node) => /^(process\.env|import\.meta\.env)$/.test(e.getText(sf));
    if (ts.isPropertyAccessExpression(node) && isEnv(node.expression)) return node.name.text;
    if (ts.isElementAccessExpression(node) && isEnv(node.expression) && ts.isStringLiteralLike(node.argumentExpression)) {
      return node.argumentExpression.text;
    }
    return null;
  }

  function visit(node: ts.Node, enclosing: string) {
    const from = isTest ? file : (declarations.ids.get(node) ?? enclosing);

    if (ts.isImportDeclaration(node)) return staticImport(node);
    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) reexport(node);
      return;
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword || requireSpecifier(node) !== null) {
        dynamicImport(node, from);
      }
      const request = httpCall(node, lookup);
      if (request && !isTest) ctx.clientCalls.push({ ...request, from, file: path, line: lineOf(node, sf) });
      const data = prismaUse(node, lookup, input.prismaModels);
      if (data) {
        ctx.graph.addEdge({
          from,
          to: data.model,
          kind: isTest ? "tests" : data.kind,
          confidence: data.confidence,
          file: path,
          line: lineOf(node, sf),
        });
      }
    }
    const env = envName(node);
    if (env) addEnv(ctx, env, from, path, lineOf(node, sf));
    if (ts.isIdentifier(node)) reference(node, from);
    ts.forEachChild(node, (child) => visit(child, from));
  }

  visit(sf, file);
}
