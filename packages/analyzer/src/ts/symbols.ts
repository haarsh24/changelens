import ts from "typescript";
import { type Declarations, requireSpecifier } from "./declarations";
import { toRelative } from "./program";
import type { Resolution } from "./resolve";

/** Turns an identifier into the graph node it refers to, using the type checker. */
export function createLookup(
  checker: ts.TypeChecker,
  declarations: Declarations,
  resolve: (specifier: string, from: string) => Resolution,
  sourceFile: (path: string) => ts.SourceFile | undefined,
) {
  const { ids, commonExports } = declarations;

  function symbolAt(identifier: ts.Node): ts.Symbol | undefined {
    const parent = identifier.parent;
    let symbol =
      parent && ts.isShorthandPropertyAssignment(parent) && parent.name === identifier
        ? checker.getShorthandAssignmentValueSymbol(parent)
        : checker.getSymbolAtLocation(identifier);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    return symbol;
  }

  const isMember = (node: ts.Node) =>
    ts.isPropertyAssignment(node) ||
    ts.isShorthandPropertyAssignment(node) ||
    ts.isPropertySignature(node) ||
    ts.isMethodSignature(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isEnumMember(node);

  function targetFile(specifier: string, from: ts.Node): string | null {
    const path = toRelative(from.getSourceFile().fileName);
    const found = path === null ? null : resolve(specifier, path);
    return found?.kind === "file" ? found.path : null;
  }

  /** The `module.exports = x` of a file, followed to x. */
  function moduleExport(path: string, depth: number): string | null {
    const direct = commonExports.get(path)?.get("default");
    if (direct) return direct;
    for (const statement of sourceFile(path)?.statements ?? []) {
      if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) continue;
      const { left, right } = statement.expression;
      if (left.getText() === "module.exports" && ts.isIdentifier(right)) return fromIdentifier(right, depth + 1);
    }
    return null;
  }

  function fromDeclaration(node: ts.Declaration, depth: number): string | null {
    const direct = ids.get(node);
    if (direct) return direct;
    if (toRelative(node.getSourceFile().fileName) === null || depth > 4) return null;

    // CommonJS: `const { a } = require("./x")`
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const holder = node.parent.parent;
      const specifier = ts.isVariableDeclaration(holder) ? requireSpecifier(holder.initializer) : null;
      const path = specifier === null ? null : targetFile(specifier, node);
      return path ? (commonExports.get(path)?.get((node.propertyName ?? node.name).getText()) ?? null) : null;
    }
    // CommonJS: `const x = require("./x")`
    if (ts.isVariableDeclaration(node)) {
      const specifier = requireSpecifier(node.initializer);
      const path = specifier === null ? null : targetFile(specifier, node);
      return path ? moduleExport(path, depth) : null;
    }
    if (ts.isPropertyAccessExpression(node) && ids.has(node.parent)) return ids.get(node.parent)!;
    if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) return fromIdentifier(node.expression, depth + 1);
    // A property of an object, interface or enum belongs to its owner.
    if (isMember(node)) {
      for (let up: ts.Node | undefined = node.parent; up && !ts.isSourceFile(up); up = up.parent) {
        if (ts.isFunctionLike(up) || ts.isBlock(up)) break;
        const id = ids.get(up);
        if (id) return id;
      }
    }
    return null;
  }

  function fromIdentifier(identifier: ts.Node, depth = 0): string | null {
    const symbol = symbolAt(identifier);
    for (const declaration of symbol?.declarations ?? []) {
      const id = fromDeclaration(declaration, depth);
      if (id) return id;
    }
    return null;
  }

  return { fromIdentifier, symbolAt };
}
