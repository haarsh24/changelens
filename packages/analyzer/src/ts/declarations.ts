import ts from "typescript";
import type { GraphNode, NodeKind } from "@changelens/shared";
import { fileId, hash, symbolId } from "../builder";
import type { Context } from "../context";

export interface ExpressRoute {
  method: string;
  path: string;
  router: ts.Identifier;
  handler: ts.Expression;
  file: string;
  line: number;
}

export interface Mount {
  parent: ts.Identifier;
  child: ts.Identifier;
  prefix: string;
}

export interface Declarations {
  /** Declaration syntax node -> graph node id. */
  ids: Map<ts.Node, string>;
  methodsByName: Map<string, string[]>;
  /** CommonJS exports per file: exported name -> graph node id. */
  commonExports: Map<string, Map<string, string>>;
  routes: ExpressRoute[];
  mounts: Mount[];
}

export const lineOf = (node: ts.Node, sf: ts.SourceFile) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

const printer = ts.createPrinter({ removeComments: true });
const print = (node: ts.Node | undefined, sf: ts.SourceFile) =>
  node ? printer.printNode(ts.EmitHint.Unspecified, node, sf) : "";

const isFunctionValue = (node: ts.Node | undefined): node is ts.ArrowFunction | ts.FunctionExpression =>
  !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

export function requireSpecifier(node: ts.Node | undefined): string | null {
  if (!node) return null;
  if (ts.isAwaitExpression(node)) return requireSpecifier(node.expression);
  if (ts.isPropertyAccessExpression(node)) return requireSpecifier(node.expression);
  if (!ts.isCallExpression(node)) return null;
  const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
  const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
  const arg = node.arguments[0];
  return (isRequire || isImport) && arg && ts.isStringLiteralLike(arg) ? arg.text : null;
}

function functionShape(fn: ts.SignatureDeclaration & { body?: ts.Node }, sf: ts.SourceFile): Partial<GraphNode> {
  const params = fn.parameters.map((p) => {
    const name = ts.isIdentifier(p.name) ? p.name.text : "{…}";
    const optional = p.questionToken || p.initializer || p.dotDotDotToken ? "?" : "";
    return `${name}${optional}${p.type ? `: ${print(p.type, sf)}` : ""}`;
  });
  const returns = print(fn.type, sf);
  const signature = [...(fn.typeParameters ?? []), ...fn.parameters].map((p) => print(p, sf)).join(",");
  return { params, returns, sigHash: hash(`${signature}:${returns}`), bodyHash: hash(print(fn.body, sf)) };
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "options", "head", "all"]);

export function collectDeclarations(
  ctx: Context,
  files: { path: string; sf: ts.SourceFile; isTest: boolean }[],
  usesExpress: boolean,
): Declarations {
  const out: Declarations = { ids: new Map(), methodsByName: new Map(), commonExports: new Map(), routes: [], mounts: [] };

  for (const { path, sf, isTest } of files) {
    if (isTest) continue;
    const topLevel: string[] = [];
    const exportsHere = new Map<string, string>();

    const add = (
      node: ts.Node,
      name: string,
      kind: NodeKind,
      shape: Partial<GraphNode> = {},
      parentId: string = fileId(path),
    ) => {
      const id = symbolId(path, name);
      ctx.graph.addNode({ id, kind, name, path, line: lineOf(node, sf), parentId, exported: false, ...shape });
      out.ids.set(node, id);
      return id;
    };

    const addMethod = (name: string, id: string) => {
      const list = out.methodsByName.get(name) ?? [];
      list.push(id);
      out.methodsByName.set(name, list);
    };

    const addValue = (node: ts.Node, name: string, value: ts.Expression) => {
      const id = isFunctionValue(value)
        ? add(node, name, "function", functionShape(value, sf))
        : add(node, name, "constant", { sigHash: hash(""), bodyHash: hash(print(value, sf)) });
      out.ids.set(value, id);
      return id;
    };

    function commonJs(statement: ts.ExpressionStatement): boolean {
      const expr = statement.expression;
      if (!ts.isBinaryExpression(expr) || expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
      const { left, right } = expr;
      if (!ts.isPropertyAccessExpression(left)) return false;
      const target = left.expression.getText(sf);
      const name = left.name.text;
      const link = (id: string) => {
        out.ids.set(expr, id);
        out.ids.set(left, id);
      };
      if (target === "module" && name === "exports") {
        if (isFunctionValue(right) || ts.isClassExpression(right)) {
          const id = addValue(statement, right.name?.text ?? "default", right);
          link(id);
          exportsHere.set("default", id);
          return true;
        }
        if (ts.isObjectLiteralExpression(right)) {
          for (const prop of right.properties) {
            if (ts.isPropertyAssignment(prop) && isFunctionValue(prop.initializer)) {
              exportsHere.set(prop.name.getText(sf), addValue(prop, prop.name.getText(sf), prop.initializer));
            } else if (ts.isMethodDeclaration(prop)) {
              exportsHere.set(prop.name.getText(sf), add(prop, prop.name.getText(sf), "function", functionShape(prop, sf)));
            }
          }
        }
        return false;
      }
      if (target === "exports" || target === "module.exports") {
        if (ts.isIdentifier(right)) return false;
        const id = addValue(statement, name, right);
        link(id);
        exportsHere.set(name, id);
        return true;
      }
      if (isFunctionValue(right)) {
        const id = addValue(statement, `${target}.${name}`, right);
        link(id);
        addMethod(name, id);
        return true;
      }
      return false;
    }

    for (const statement of sf.statements) {
      if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) continue;
      if (ts.isFunctionDeclaration(statement)) {
        // Overload signatures share one node; the implementation provides the shape.
        add(statement, statement.name?.text ?? "default", "function", functionShape(statement, sf));
      } else if (ts.isClassDeclaration(statement)) {
        const name = statement.name?.text ?? "default";
        const fields = statement.members.filter(
          (m) => !ts.isMethodDeclaration(m) && !(ts.isPropertyDeclaration(m) && isFunctionValue(m.initializer)),
        );
        const heritage = (statement.heritageClauses ?? []).map((h) => print(h, sf)).join(" ");
        const shape = fields.map((m) => print(m, sf)).join("\n");
        const classId = add(statement, name, "class", { sigHash: hash(heritage), bodyHash: hash(shape) });
        for (const member of statement.members) {
          const memberName = member.name && ts.isIdentifier(member.name) ? member.name.text : member.name?.getText(sf);
          if (!memberName) continue;
          let id: string | null = null;
          if (ts.isMethodDeclaration(member) || ts.isGetAccessor(member) || ts.isSetAccessor(member)) {
            id = add(member, `${name}.${memberName}`, "method", functionShape(member, sf), classId);
          } else if (ts.isPropertyDeclaration(member) && isFunctionValue(member.initializer)) {
            id = add(member, `${name}.${memberName}`, "method", functionShape(member.initializer, sf), classId);
          }
          if (id) addMethod(memberName, id);
        }
      } else if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const value = declaration.initializer;
          if (!ts.isIdentifier(declaration.name) || requireSpecifier(value) !== null) continue;
          if (isFunctionValue(value)) {
            const id = add(declaration, declaration.name.text, "function", functionShape(value, sf));
            out.ids.set(value, id);
          } else {
            add(declaration, declaration.name.text, "constant", {
              sigHash: hash(print(declaration.type, sf)),
              bodyHash: hash(print(value, sf)),
            });
          }
        }
      } else if (
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)
      ) {
        const members = ts.isTypeAliasDeclaration(statement)
          ? print(statement.type, sf)
          : statement.members.map((m) => print(m, sf)).join("\n");
        add(statement, statement.name.text, "type", { sigHash: hash(members), bodyHash: hash(members) });
      } else if (ts.isExportAssignment(statement)) {
        if (!ts.isIdentifier(statement.expression)) addValue(statement, "default", statement.expression);
      } else if (!(ts.isExpressionStatement(statement) && commonJs(statement))) {
        topLevel.push(print(statement, sf));
      }
    }

    const file = ctx.graph.node(fileId(path));
    if (file) file.bodyHash = hash(topLevel.join("\n"));
    if (exportsHere.size) out.commonExports.set(path, exportsHere);

    if (usesExpress) collectExpress(path, sf, add);
  }

  /** Express routes are found here so that inline handlers become symbols of their own. */
  function collectExpress(
    path: string,
    sf: ts.SourceFile,
    add: (node: ts.Node, name: string, kind: NodeKind, shape?: Partial<GraphNode>) => string,
  ) {
    const routers = new Set<string>();
    const importsExpress = /["']express["']/.test(sf.text);
    const find = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const init = node.initializer;
        if (
          importsExpress &&
          (ts.isCallExpression(init) || ts.isNewExpression(init)) &&
          /^(express|express\.Router|Router)$/.test(init.expression.getText(sf))
        ) {
          routers.add(node.name.text);
        }
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const receiver = node.expression.expression;
        const verb = node.expression.name.text;
        const [first, ...rest] = node.arguments;
        if (ts.isIdentifier(receiver) && (routers.has(receiver.text) || /^(app|router)$/.test(receiver.text))) {
          const url = first && ts.isStringLiteralLike(first) ? first.text : null;
          if (HTTP_METHODS.has(verb) && url?.startsWith("/") && rest.length) {
            const handler = rest[rest.length - 1];
            const method = verb === "all" ? "ANY" : verb.toUpperCase();
            if (isFunctionValue(handler)) {
              add(handler, `handler ${method} ${url}`, "function", functionShape(handler, sf));
            }
            out.routes.push({ method, path: url, router: receiver, handler, file: path, line: lineOf(node, sf) });
          } else if (verb === "use") {
            const prefix = url ?? "";
            for (const child of url === null ? node.arguments : rest) {
              if (ts.isIdentifier(child)) out.mounts.push({ parent: receiver, child, prefix });
            }
          }
        }
      }
      ts.forEachChild(node, find);
    };
    find(sf);
  }

  return out;
}
