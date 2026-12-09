import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser, type Node, type Tree } from "web-tree-sitter";
import type { SourceFile } from "../scan";

let parserPromise: Promise<Parser> | null = null;

// Found by walking up to node_modules, not with require.resolve: a bundler would follow that
// and try to compile the grammar.
function grammarPath(): string {
  for (const start of [dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
    for (let dir = start; ; dir = dirname(dir)) {
      const file = join(/* turbopackIgnore: true */ dir, "node_modules/tree-sitter-java/tree-sitter-java.wasm");
      if (existsSync(file)) return file;
      if (dir === dirname(dir)) break;
    }
  }
  throw new Error("The Java grammar file is missing.");
}

/**
 * The grammar cannot read a type annotation on an array or varargs type (`Object @Nullable ... rest`,
 * `byte @Nullable [] bytes`), which JSpecify made common, and it drops the whole method when it meets one.
 * Blanking the annotation keeps every line and column where they were.
 */
export function forGrammar(source: string): string {
  return source.replace(/@[A-Za-z_$][\w$.]*(?:\([^()]*\))?(?=\s*(?:\.\.\.|\[))/g, (match) => match.replace(/[^\n]/g, " "));
}

export function javaParser(): Promise<Parser> {
  parserPromise ??= (async () => {
    await Parser.init();
    const language = await Language.load(grammarPath());
    const parser = new Parser();
    parser.setLanguage(language);
    return parser;
  })();
  return parserPromise;
}

export const children = (node: Node | null | undefined): Node[] =>
  (node?.namedChildren.filter((c) => c !== null && c.type !== "line_comment" && c.type !== "block_comment") as Node[]) ?? [];

export const field = (node: Node, name: string) => node.childForFieldName(name);
export const line = (node: Node) => node.startPosition.row + 1;

export type TypeKind = "class" | "interface" | "enum" | "record" | "annotation";

export interface JavaImport {
  /** `a.b.C` for a type, `a.b` for a wildcard, `a.b.C.member` for a static import. */
  fqn: string;
  isStatic: boolean;
  star: boolean;
  line: number;
}

export interface JavaMethod {
  /** "new" for constructors. Overloads share one entry. */
  name: string;
  nodes: Node[];
}

export interface JavaField {
  name: string;
  typeNode: Node | null;
  value: Node | null;
  isConstant: boolean;
  isPrivate: boolean;
  node: Node;
}

export interface JavaType {
  /** `Outer.Inner` for a nested type. */
  name: string;
  simple: string;
  kind: TypeKind;
  node: Node;
  annotations: Node[];
  keywords: Set<string>;
  parent: JavaType | null;
  nested: JavaType[];
  methods: Map<string, JavaMethod>;
  fields: Map<string, JavaField>;
  /** Fields and initialisers: everything that is neither a method nor a nested type. */
  members: Node[];
}

export interface JavaUnit {
  source: SourceFile;
  tree: Tree;
  pkg: string;
  imports: JavaImport[];
  types: JavaType[];
}

const TYPE_KINDS: Record<string, TypeKind> = {
  class_declaration: "class",
  interface_declaration: "interface",
  enum_declaration: "enum",
  record_declaration: "record",
  annotation_type_declaration: "annotation",
};

export const isTypeDeclaration = (node: Node) => Object.hasOwn(TYPE_KINDS, node.type);

/** The modifier keywords and annotations written before a declaration. */
export function modifiersOf(node: Node): { keywords: Set<string>; annotations: Node[] } {
  const modifiers = children(node).find((c) => c.type === "modifiers");
  const keywords = new Set<string>();
  const annotations: Node[] = [];
  for (const child of modifiers?.children ?? []) {
    if (!child) continue;
    if (child.type === "annotation" || child.type === "marker_annotation") annotations.push(child);
    else if (!child.isNamed) keywords.add(child.type);
  }
  return { keywords, annotations };
}

/** The annotation's name without its package: `@org.x.Entity` is `Entity`. */
export const annotationName = (annotation: Node): string => (field(annotation, "name")?.text ?? "").split(".").pop()!;

function readType(node: Node, parent: JavaType | null): JavaType {
  const simple = field(node, "name")!.text;
  const { keywords, annotations } = modifiersOf(node);
  const type: JavaType = {
    name: parent ? `${parent.name}.${simple}` : simple,
    simple,
    kind: TYPE_KINDS[node.type],
    node,
    annotations,
    keywords,
    parent,
    nested: [],
    methods: new Map(),
    fields: new Map(),
    members: [],
  };

  const addMethod = (name: string, member: Node) => {
    const existing = type.methods.get(name);
    if (existing) existing.nodes.push(member);
    else type.methods.set(name, { name, nodes: [member] });
  };

  // Record components are fields too.
  if (node.type === "record_declaration") {
    for (const component of children(field(node, "parameters"))) {
      const name = field(component, "name")?.text;
      if (name) {
        type.fields.set(name, { name, typeNode: field(component, "type"), value: null, isConstant: false, isPrivate: true, node: component });
      }
    }
  }

  const body = field(node, "body");
  const members =
    body?.type === "enum_body"
      ? children(body).flatMap((c) => (c.type === "enum_body_declarations" ? children(c) : []))
      : children(body);
  for (const member of members) {
    if (isTypeDeclaration(member)) {
      type.nested.push(readType(member, type));
    } else if (member.type === "method_declaration") {
      addMethod(field(member, "name")!.text, member);
    } else if (member.type === "constructor_declaration" || member.type === "compact_constructor_declaration") {
      addMethod("new", member);
    } else if (member.type === "field_declaration" || member.type === "constant_declaration") {
      const { keywords: own } = modifiersOf(member);
      // Interface fields are implicitly constants.
      const isConstant = (own.has("static") && own.has("final")) || node.type === "interface_declaration";
      for (const declarator of member.childrenForFieldName("declarator")) {
        const name = field(declarator!, "name")?.text;
        if (!name) continue;
        type.fields.set(name, {
          name,
          typeNode: field(member, "type"),
          value: field(declarator!, "value"),
          isConstant,
          isPrivate: own.has("private"),
          node: member,
        });
      }
      type.members.push(member);
    } else {
      type.members.push(member);
    }
  }
  return type;
}

export function readUnit(source: SourceFile, tree: Tree): JavaUnit {
  const unit: JavaUnit = { source, tree, pkg: "", imports: [], types: [] };
  for (const node of children(tree.rootNode)) {
    if (node.type === "package_declaration") {
      unit.pkg = children(node).find((c) => /identifier$/.test(c.type))?.text ?? "";
    } else if (node.type === "import_declaration") {
      const name = children(node).find((c) => /identifier$/.test(c.type));
      if (!name) continue;
      unit.imports.push({
        fqn: name.text,
        isStatic: node.children.some((c) => c?.type === "static"),
        star: node.children.some((c) => c?.type === "asterisk"),
        line: line(node),
      });
    } else if (isTypeDeclaration(node)) {
      unit.types.push(readType(node, null));
    }
  }
  return unit;
}

/** `java.util.List` from a plain, scoped or generic type, or from `a.b.c` written as an expression. */
export function dotted(node: Node | null | undefined): string | null {
  if (!node) return null;
  switch (node.type) {
    case "identifier":
    case "type_identifier":
      return node.text;
    case "scoped_identifier":
    case "scoped_type_identifier":
    case "field_access":
      return node.text.replace(/\s+/g, "");
    case "generic_type":
      return dotted(children(node)[0]);
    default:
      return null;
  }
}

/** A string written out in the source: `"a"`, or `"a" + "b"`. Anything computed is null. */
export function literalString(node: Node | null | undefined): string | null {
  if (!node) return null;
  if (node.type === "string_literal") {
    if (node.text.startsWith('"""')) return node.text.slice(3, -3);
    return children(node).filter((c) => c.type === "string_fragment" || c.type === "escape_sequence").map((c) => c.text).join("");
  }
  if (node.type === "parenthesized_expression") return literalString(children(node)[0]);
  if (node.type === "binary_expression" && field(node, "operator")?.text === "+") {
    const left = literalString(field(node, "left"));
    const right = literalString(field(node, "right"));
    return left !== null && right !== null ? left + right : null;
  }
  return null;
}

/** Plain tokens with comments dropped, so that reformatting a method does not count as changing it. */
export function codeOf(node: Node | null | undefined): string {
  if (!node) return "";
  if (node.type === "line_comment" || node.type === "block_comment") return "";
  return node.childCount ? node.children.map((c) => codeOf(c)).join(" ") : node.text;
}
