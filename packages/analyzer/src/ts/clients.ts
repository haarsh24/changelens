import ts from "typescript";
import type { Confidence } from "@changelens/shared";
import type { createLookup } from "./symbols";

type Lookup = ReturnType<typeof createLookup>;

function initializerOf(identifier: ts.Identifier, lookup: Lookup): ts.Expression | undefined {
  const declaration = lookup.symbolAt(identifier)?.valueDeclaration;
  return declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
}

function urlText(node: ts.Expression, lookup: Lookup, depth = 0): { text: string; literal: boolean } | null {
  if (ts.isStringLiteralLike(node)) return { text: node.text, literal: true };
  if (ts.isTemplateExpression(node)) {
    const text = node.head.text + node.templateSpans.map((s) => `:x${s.literal.text}`).join("");
    return { text, literal: false };
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = urlText(node.left, lookup, depth + 1);
    const right = urlText(node.right, lookup, depth + 1);
    if (!left && !right) return null;
    return { text: (left?.text ?? ":x") + (right?.text ?? ":x"), literal: false };
  }
  if (ts.isIdentifier(node) && depth < 3) {
    const value = initializerOf(node, lookup);
    return value ? urlText(value, lookup, depth + 1) : null;
  }
  return null;
}

/** Keeps only same-application paths: external hosts are never matched to our routes. */
function localPath(text: string): string | null {
  let url = text.replace(/^:x(?=\/)/, "");
  const absolute = /^https?:\/\/([^/]+)(\/.*)?$/.exec(url);
  if (absolute) {
    if (!/^(localhost|127\.0\.0\.1)(:|$)/.test(absolute[1])) return null;
    url = absolute[2] ?? "/";
  }
  url = url.split("?")[0].split("#")[0];
  if (!url.startsWith("/")) return null;
  return url
    .split("/")
    .map((segment) => (segment.includes(":x") ? ":x" : segment))
    .join("/");
}

function property(object: ts.Expression | undefined, name: string): ts.Expression | undefined {
  if (!object || !ts.isObjectLiteralExpression(object)) return undefined;
  for (const p of object.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText() === name) return p.initializer;
  }
  return undefined;
}

const VERBS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);

/** Recognises `fetch(...)`, `axios(...)`, `axios.get(...)` and `axios.create()` instances. */
export function httpCall(call: ts.CallExpression, lookup: Lookup): { method: string; path: string; literal: boolean } | null {
  const callee = call.expression;
  let urlNode: ts.Expression | undefined;
  let method = "GET";
  let base = "";

  const clientBase = (id: ts.Identifier): string | null => {
    if (id.text === "axios") return "";
    const value = initializerOf(id, lookup);
    if (!value || !ts.isCallExpression(value) || value.expression.getText() !== "axios.create") return null;
    const baseUrl = property(value.arguments[0], "baseURL");
    return baseUrl ? (localPath(urlText(baseUrl, lookup)?.text ?? "") ?? "") : "";
  };

  const methodFrom = (options: ts.Expression | undefined) => {
    const value = property(options, "method");
    return value && ts.isStringLiteralLike(value) ? value.text.toUpperCase() : "GET";
  };

  if (ts.isIdentifier(callee) && callee.text === "fetch" && !lookup.fromIdentifier(callee)) {
    urlNode = call.arguments[0];
    method = methodFrom(call.arguments[1]);
  } else if (ts.isIdentifier(callee)) {
    const found = clientBase(callee);
    if (found === null) return null;
    base = found;
    const first = call.arguments[0];
    const config = first && ts.isObjectLiteralExpression(first) ? first : call.arguments[1];
    urlNode = first && ts.isObjectLiteralExpression(first) ? property(first, "url") : first;
    method = methodFrom(config);
  } else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && VERBS.has(callee.name.text)) {
    const found = clientBase(callee.expression);
    if (found === null) return null;
    base = found;
    urlNode = call.arguments[0];
    method = callee.name.text.toUpperCase();
  } else {
    return null;
  }

  const url = urlNode ? urlText(urlNode, lookup) : null;
  if (!url) return null;
  const path = localPath(url.text);
  if (path === null) return null;
  return { method, path: base.replace(/\/$/, "") + path, literal: url.literal };
}

const READS = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy"]);
const WRITES = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "upsert", "delete", "deleteMany"]);

/** `prisma.user.findMany()` reads the User model. */
export function prismaUse(
  call: ts.CallExpression,
  lookup: Lookup,
  models: Map<string, string>,
): { model: string; kind: "reads" | "writes"; confidence: Confidence } | null {
  const callee = call.expression;
  if (!models.size || !ts.isPropertyAccessExpression(callee) || !ts.isPropertyAccessExpression(callee.expression)) return null;
  const verb = callee.name.text;
  const kind = READS.has(verb) ? "reads" : WRITES.has(verb) ? "writes" : null;
  const model = models.get(callee.expression.name.text);
  if (!kind || !model) return null;
  const client = callee.expression.expression;
  const name = ts.isPropertyAccessExpression(client) ? client.name : client;
  if (!ts.isIdentifier(name)) return null;
  let declaration = lookup.symbolAt(name)?.valueDeclaration;
  const value = declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
  if (value && value.getText().includes("new PrismaClient")) return { model, kind, confidence: "certain" };
  return /^(prisma|db|tx)$/i.test(name.text) ? { model, kind, confidence: "likely" } : null;
}
