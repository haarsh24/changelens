import type { Node } from "web-tree-sitter";
import type { Confidence, EdgeKind, GraphNode } from "@changelens/shared";
import { fileId, hash, symbolId } from "../builder";
import { addEnv, addPackage, type Context } from "../context";
import { addRoute } from "../routes";
import type { SourceFile } from "../scan";
import {
  annotationName,
  children,
  codeOf,
  dotted,
  field,
  forGrammar,
  javaParser,
  line,
  literalString,
  modifiersOf,
  readUnit,
  type JavaImport,
  type JavaType,
  type JavaUnit,
} from "./parse";

/** Classes that ship with the JDK are not dependencies worth drawing. */
const JDK = /^(java|javax|jdk|sun|com\.sun)(\.|$)/;

const MODEL_ANNOTATIONS = new Set(["Entity", "MappedSuperclass", "Embeddable", "Table", "Document", "NodeEntity", "RelationshipEntity"]);

const COMMON = new Set([
  "get", "set", "add", "put", "remove", "size", "equals", "hashCode", "toString", "name", "value", "of", "build", "map",
  "filter", "collect", "stream", "forEach", "isEmpty", "contains", "close", "run", "apply", "accept", "test", "length",
  "init", "start", "stop", "create", "update", "delete", "save", "find", "load", "read", "write", "execute", "process",
  "handle", "getId", "setId", "getName", "setName", "getValue", "iterator", "next", "hasNext", "clear", "toList", "orElse",
  "isPresent", "ifPresent", "orElseThrow", "valueOf", "compareTo", "clone", "copy", "validate", "parse", "format",
]);

const READS = /^(find|get|read|query|search|count|exists|stream|load|select|fetch|list)/;
const WRITES = /^(save|insert|update|delete|remove|persist|merge|store|upsert|flush)/;

const SPRING_VERBS: Record<string, string> = {
  GetMapping: "GET",
  PostMapping: "POST",
  PutMapping: "PUT",
  PatchMapping: "PATCH",
  DeleteMapping: "DELETE",
};
const JAXRS_VERBS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

const text = (node: Node | null | undefined) => node?.text.replace(/\s+/g, " ") ?? "";

interface Info {
  id: string;
  fqn: string;
  unit: JavaUnit;
  type: JavaType;
}

/** What is known about a variable: a type from this repository, a type from elsewhere, or nothing. */
interface Var {
  id?: string;
  external?: boolean;
}

type Receiver = { id: string; isType: boolean } | "external" | "unknown";

interface Scope {
  from: string;
  type: JavaType | null;
  typeId: string | null;
  vars: Map<string, Var>;
}

function methodShape(node: Node) {
  const params = children(field(node, "parameters")).map((p) => {
    if (p.type === "spread_parameter") {
      const declarator = children(p).find((c) => c.type === "variable_declarator");
      const type = children(p).find((c) => c.type !== "modifiers" && c.type !== "variable_declarator");
      return `${declarator ? (field(declarator, "name")?.text ?? "args") : "args"}?: ${text(type)}...`;
    }
    return `${field(p, "name")?.text ?? "_"}: ${text(field(p, "type"))}`;
  });
  const returns = node.type === "method_declaration" ? text(field(node, "type")) : "";
  return {
    params,
    returns,
    sig: `${codeOf(field(node, "parameters"))}:${returns}`,
    body: codeOf(field(node, "body")),
  };
}

/** The types after `extends` and `implements`. */
function parentTypes(type: JavaType): Node[] {
  const superclass = field(type.node, "superclass");
  return [
    ...children(superclass),
    ...children(field(type.node, "interfaces")).flatMap((i) => children(i)),
    ...children(type.node).filter((c) => c.type === "extends_interfaces").flatMap((i) => children(i).flatMap((l) => children(l))),
  ];
}

/** Spring projects that are versioned on their own. The rest of `org.springframework.*` is one library. */
const SPRING_PROJECTS = new Set([
  "boot", "data", "security", "cloud", "batch", "integration", "kafka", "amqp", "ws", "session", "shell", "hateoas",
  "restdocs", "statemachine", "vault", "graphql", "modulith", "ai",
]);

/** The library an import belongs to: `com.fasterxml.jackson` for `com.fasterxml.jackson.databind.ObjectMapper`. */
function packageName(imported: JavaImport): string {
  const segments = imported.fqn.split(".");
  const end = segments.findIndex((s) => /^[A-Z]/.test(s));
  const owner = end === -1 ? segments : segments.slice(0, end);
  if (owner[0] === "org" && owner[1] === "springframework" && !SPRING_PROJECTS.has(owner[2] ?? "")) return "org.springframework";
  return owner.slice(0, 3).join(".");
}

export async function analyzeJava(ctx: Context, sources: SourceFile[], tick: () => Promise<void>) {
  if (!sources.length) return;
  const parser = await javaParser();
  const units: JavaUnit[] = [];
  const byFqn = new Map<string, Info>();
  const byId = new Map<string, Info>();
  const declaredPackages = new Set<string>();
  /** Types and packages declared in test sources. Tests import each other's helpers, which are ours but not drawn. */
  const testTypes = new Set<string>();
  const testPackages = new Set<string>();
  const methodsByName = new Map<string, string[]>();
  const supers = new Map<string, string[]>();
  /** A repository interface, and the entity it stores. */
  const entityOf = new Map<string, string>();

  // Pass 1: declare every type, method and constant.
  for (const source of sources) {
    const tree = parser.parse(forGrammar(source.content))!;
    if (tree.rootNode.hasError) ctx.parseErrors.push(source.path);
    const unit = readUnit(source, tree);
    units.push(unit);
    const file = ctx.graph.node(fileId(source.path))!;
    file.bodyHash = hash(`${unit.pkg};${unit.imports.map((i) => i.fqn).join(",")}`);
    if (source.isTest) {
      testPackages.add(unit.pkg);
      const note = (type: JavaType) => {
        testTypes.add(unit.pkg ? `${unit.pkg}.${type.name}` : type.name);
        type.nested.forEach(note);
      };
      unit.types.forEach(note);
      continue;
    }
    declaredPackages.add(unit.pkg);

    const declare = (type: JavaType) => {
      const id = symbolId(source.path, type.name);
      const model = type.annotations.some((a) => MODEL_ANNOTATIONS.has(annotationName(a)));
      const header = [field(type.node, "type_parameters"), field(type.node, "superclass"), field(type.node, "interfaces")]
        .concat(children(type.node).filter((c) => c.type === "extends_interfaces"))
        .map(codeOf)
        .join(" ");
      const isPublic = type.parent ? !type.keywords.has("private") : type.keywords.has("public");
      ctx.graph.addNode({
        id,
        kind: model ? "model" : type.kind === "class" || type.kind === "record" ? "class" : "type",
        name: type.name,
        path: source.path,
        line: line(type.node),
        parentId: type.parent ? symbolId(source.path, type.parent.name) : file.id,
        exported: isPublic,
        sigHash: hash(`${[...type.keywords].sort().join(" ")} ${header}`),
        bodyHash: hash(type.members.map(codeOf).join("\n")),
      });
      const info: Info = { id, fqn: unit.pkg ? `${unit.pkg}.${type.name}` : type.name, unit, type };
      if (!byFqn.has(info.fqn)) byFqn.set(info.fqn, info);
      byId.set(id, info);

      for (const method of type.methods.values()) {
        const methodId = symbolId(source.path, `${type.name}.${method.name}`);
        const shapes = method.nodes.map(methodShape);
        const keywords = modifiersOf(method.nodes[0]).keywords;
        ctx.graph.addNode({
          id: methodId,
          kind: "method",
          name: method.name === "new" ? `new ${type.name}` : `${type.name}.${method.name}`,
          path: source.path,
          line: line(method.nodes[0]),
          parentId: id,
          exported: !keywords.has("private"),
          params: shapes[0].params,
          returns: shapes[0].returns,
          // Every overload counts: changing any of them changes the signature.
          sigHash: hash(shapes.map((s) => s.sig).sort().join("|")),
          bodyHash: hash(shapes.map((s) => s.body).join("|")),
        });
        if (method.name !== "new" && !keywords.has("private")) {
          methodsByName.set(method.name, [...(methodsByName.get(method.name) ?? []), methodId]);
        }
      }
      for (const constant of type.fields.values()) {
        if (!constant.isConstant || constant.isPrivate) continue;
        ctx.graph.addNode({
          id: symbolId(source.path, `${type.name}.${constant.name}`),
          kind: "constant",
          name: `${type.name}.${constant.name}`,
          path: source.path,
          line: line(constant.node),
          parentId: id,
          exported: true,
          sigHash: hash(text(constant.typeNode)),
          bodyHash: hash(codeOf(constant.value)),
        });
      }
      type.nested.forEach(declare);
    };
    unit.types.forEach(declare);
  }

  // Which names look like they belong to this repository.
  const localRoots = new Set([...declaredPackages].filter(Boolean).map((p) => p.split(".").slice(0, 3).join(".")));

  // --- Resolving names ---------------------------------------------------------------------

  /** Java's order: nested types, single imports, the same package, then wildcard imports. */
  const resolveName = (name: string, unit: JavaUnit, from: JavaType | null): Info | undefined => {
    const dot = name.indexOf(".");
    if (dot > 0) {
      const head = resolveName(name.slice(0, dot), unit, from);
      return head ? byFqn.get(`${head.fqn}.${name.slice(dot + 1)}`) : byFqn.get(name);
    }
    const prefix = unit.pkg ? `${unit.pkg}.` : "";
    for (let t = from; t; t = t.parent) {
      const nested = byFqn.get(`${prefix}${t.name}.${name}`);
      if (nested) return nested;
    }
    const imported = unit.imports.find((i) => !i.isStatic && !i.star && i.fqn.endsWith(`.${name}`));
    const single = imported && byFqn.get(imported.fqn);
    if (single) return single;
    const samePackage = byFqn.get(`${prefix}${name}`);
    if (samePackage) return samePackage;
    for (const i of unit.imports) {
      if (i.isStatic || !i.star) continue;
      const hit = byFqn.get(`${i.fqn}.${name}`);
      if (hit) return hit;
    }
    return undefined;
  };

  const typed = (node: Node | null | undefined, unit: JavaUnit, from: JavaType | null): Var => {
    if (!node) return {};
    let n = node;
    if (n.type === "generic_type") n = children(n)[0] ?? n;
    if (n.type !== "type_identifier" && n.type !== "scoped_type_identifier") return { external: true };
    const name = dotted(n)!;
    if (name === "var") return {};
    const info = resolveName(name, unit, from);
    return info ? { id: info.id } : { external: true };
  };

  /** The declared method, found on the type itself or on a parent. */
  const methodOf = (typeId: string, name: string, depth = 0): { id: string; direct: boolean } | undefined => {
    const own = `${typeId}.${name}`;
    if (ctx.graph.node(own)?.kind === "method") return { id: own, direct: depth === 0 };
    if (depth > 5) return undefined;
    for (const parent of supers.get(typeId) ?? []) {
      const found = methodOf(parent, name, depth + 1);
      if (found) return { id: found.id, direct: false };
    }
    return undefined;
  };

  const entityFor = (typeId: string, depth = 0): string | undefined => {
    const own = entityOf.get(typeId);
    if (own || depth > 5) return own;
    for (const parent of supers.get(typeId) ?? []) {
      const found = entityFor(parent, depth + 1);
      if (found) return found;
    }
    return undefined;
  };

  const fieldVar = (info: Info, name: string, depth = 0): Var | undefined => {
    const own = info.type.fields.get(name);
    if (own) return typed(own.typeNode, info.unit, info.type);
    if (depth > 5) return undefined;
    for (const parent of supers.get(info.id) ?? []) {
      const found = byId.get(parent) && fieldVar(byId.get(parent)!, name, depth + 1);
      if (found) return found;
    }
    return undefined;
  };

  // Pass 1b: parents, and the entity behind each repository.
  for (const unit of units) {
    const declare = (type: JavaType) => {
      const id = symbolId(unit.source.path, type.name);
      const ids: string[] = [];
      for (const parent of parentTypes(type)) {
        const name = dotted(parent);
        const info = name ? resolveName(name, unit, type) : undefined;
        if (info) ids.push(info.id);
        if (parent.type === "generic_type" && /Repository$/.test(name ?? "")) {
          const arg = children(children(parent).find((c) => c.type === "type_arguments"))[0];
          const entity = arg && resolveName(dotted(arg) ?? "", unit, type);
          if (entity) entityOf.set(id, entity.id);
        }
      }
      if (ids.length) supers.set(id, ids);
      type.nested.forEach(declare);
    };
    if (!unit.source.isTest) unit.types.forEach(declare);
  }

  // The other direction: who extends or implements a type, directly or further down.
  const children_ = new Map<string, string[]>();
  for (const [child, parents] of supers) for (const parent of parents) children_.set(parent, [...(children_.get(parent) ?? []), child]);
  const below = new Map<string, string[]>();
  const descendants = (id: string): string[] => {
    const known = below.get(id);
    if (known) return known;
    const seen = new Set<string>();
    const walk = (t: string) => {
      for (const c of children_.get(t) ?? []) if (!seen.has(c)) (seen.add(c), walk(c));
    };
    walk(id);
    below.set(id, [...seen]);
    return [...seen];
  };
  /** A call through an interface or base class can land in any override. Past this many, the guess is noise. */
  const MAX_OVERRIDES = 8;

  // A method that overrides or implements another one is changed when that one changes.
  for (const info of byId.values()) {
    for (const method of info.type.methods.values()) {
      if (method.name === "new") continue;
      for (const parent of supers.get(info.id) ?? []) {
        const overridden = methodOf(parent, method.name);
        if (!overridden) continue;
        ctx.graph.addEdge({
          from: symbolId(info.unit.source.path, `${info.type.name}.${method.name}`),
          to: overridden.id,
          kind: "extends",
          confidence: "likely",
          file: info.unit.source.path,
          line: line(method.nodes[0]),
        });
        break;
      }
    }
  }

  // Pass 2: link uses to declarations.
  let done = 0;
  for (const unit of units) {
    const { path, isTest } = unit.source;
    const file = fileId(path);
    const staticNames = new Map<string, string>();
    const staticStars: string[] = [];

    for (const imported of unit.imports) {
      ctx.imports.total++;
      let target: Info | undefined;
      if (imported.isStatic) {
        const owner = imported.star ? imported.fqn : imported.fqn.slice(0, imported.fqn.lastIndexOf("."));
        target = byFqn.get(owner);
        if (target && imported.star) staticStars.push(target.id);
        else if (target) staticNames.set(imported.fqn.slice(imported.fqn.lastIndexOf(".") + 1), target.id);
      } else if (imported.star) {
        if (declaredPackages.has(imported.fqn) || byFqn.has(imported.fqn)) {
          ctx.imports.resolved++;
          continue;
        }
      } else {
        target = byFqn.get(imported.fqn);
      }
      if (target) {
        ctx.imports.resolved++;
        ctx.graph.addEdge({ from: file, to: target.id, kind: "imports", file: path, line: imported.line });
        continue;
      }
      const looksLocal = [...localRoots].some((r) => imported.fqn === r || imported.fqn.startsWith(`${r}.`));
      const owner = imported.isStatic && !imported.star ? imported.fqn.slice(0, imported.fqn.lastIndexOf(".")) : imported.fqn;
      if (testTypes.has(owner) || (imported.star && testPackages.has(imported.fqn))) {
        ctx.imports.resolved++;
        continue;
      }
      if (looksLocal) continue; // it looked like ours but was not found
      ctx.imports.resolved++;
      if (!JDK.test(imported.fqn)) addPackage(ctx, "maven", packageName(imported), file, path, imported.line);
    }

    const edge = (scope: Scope, to: string, kind: EdgeKind, node: Node, confidence: Confidence = "certain") => {
      if (to === scope.from || to === scope.typeId) return;
      const isData = kind === "reads" || kind === "writes";
      ctx.graph.addEdge({
        from: scope.from,
        to,
        kind: isTest && !isData ? "tests" : kind,
        confidence,
        file: path,
        line: line(node),
      });
    };

    const lookupVar = (name: string, scope: Scope): Var | undefined => {
      const local = scope.vars.get(name);
      if (local) return local;
      for (let t = scope.type; t; t = t.parent) {
        const info = byId.get(symbolId(path, t.name));
        const found = info ? fieldVar(info, name) : t.fields.has(name) ? typed(t.fields.get(name)!.typeNode, unit, t) : undefined;
        if (found) return found;
      }
      return undefined;
    };

    const methodInScope = (scope: Scope, name: string) => {
      for (let t = scope.type; t; t = t.parent) {
        const found = methodOf(symbolId(path, t.name), name);
        if (found) return found;
      }
      const direct = staticNames.get(name);
      const viaName = direct && methodOf(direct, name);
      if (viaName) return viaName;
      for (const owner of staticStars) {
        const found = methodOf(owner, name);
        if (found) return found;
      }
      return undefined;
    };

    /** Only literal strings, and constants that are literal strings, can name a URL. */
    const stringOf = (node: Node | null | undefined, from: JavaType | null): string | null => {
      if (!node) return null;
      const literal = literalString(node);
      if (literal !== null) return literal;
      if (node.type === "binary_expression" && field(node, "operator")?.text === "+") {
        const left = stringOf(field(node, "left"), from);
        const right = stringOf(field(node, "right"), from);
        return left !== null && right !== null ? left + right : null;
      }
      if (node.type === "identifier") {
        for (let t = from; t; t = t.parent) {
          const f = t.fields.get(node.text);
          if (f?.value && f.isConstant) return stringOf(f.value, t);
        }
      }
      if (node.type === "field_access") {
        const owner = dotted(field(node, "object"));
        const info = owner ? resolveName(owner, unit, from) : undefined;
        const f = info?.type.fields.get(field(node, "field")?.text ?? "");
        return f?.value && f.isConstant ? stringOf(f.value, info!.type) : null;
      }
      return null;
    };

    const receiver = (node: Node, scope: Scope): Receiver => {
      switch (node.type) {
        case "identifier": {
          const v = lookupVar(node.text, scope);
          if (v) return v.id ? { id: v.id, isType: false } : v.external ? "external" : "unknown";
          const info = resolveName(node.text, unit, scope.type);
          return info ? { id: info.id, isType: true } : "external";
        }
        case "this":
          return scope.typeId ? { id: scope.typeId, isType: false } : "unknown";
        case "field_access": {
          const owner = field(node, "object");
          const name = field(node, "field")?.text ?? "";
          if (owner?.type === "this") {
            const v = lookupVar(name, scope);
            return v?.id ? { id: v.id, isType: false } : v?.external ? "external" : "unknown";
          }
          const info = resolveName(dotted(node) ?? "", unit, scope.type);
          return info ? { id: info.id, isType: true } : "unknown";
        }
        case "object_creation_expression": {
          const v = typed(field(node, "type"), unit, scope.type);
          return v.id ? { id: v.id, isType: false } : "external";
        }
        case "cast_expression": {
          const v = typed(field(node, "type"), unit, scope.type);
          return v.id ? { id: v.id, isType: false } : "external";
        }
        case "parenthesized_expression": {
          const inner = children(node)[0];
          return inner ? receiver(inner, scope) : "unknown";
        }
        case "string_literal":
        case "decimal_integer_literal":
          return "external";
        default:
          return "unknown";
      }
    };

    // --- Walking a body --------------------------------------------------------------------

    const references = (name: string | null, node: Node, scope: Scope) => {
      const info = name ? resolveName(name, unit, scope.type) : undefined;
      if (info) edge(scope, info.id, "references", node);
    };

    function annotation(node: Node, scope: Scope) {
      references(dotted(field(node, "name")), node, scope);
      for (const arg of children(field(node, "arguments"))) {
        visit(arg.type === "element_value_pair" ? field(arg, "value")! : arg, scope);
      }
    }

    function invocation(node: Node, scope: Scope) {
      const name = field(node, "name")!.text;
      const object = field(node, "object");

      if (!object) {
        const found = methodInScope(scope, name);
        if (found) edge(scope, found.id, "calls", node, found.direct ? "certain" : "likely");
      } else if (object.type === "super") {
        for (const parent of scope.typeId ? (supers.get(scope.typeId) ?? []) : []) {
          const found = methodOf(parent, name);
          if (found) {
            edge(scope, found.id, "calls", node, "likely");
            break;
          }
        }
      } else {
        if (object.type === "identifier" && object.text === "System" && name === "getenv") {
          const variable = literalString(children(field(node, "arguments"))[0]);
          if (variable) addEnv(ctx, variable, scope.from, path, line(node));
        }
        const recv = receiver(object, scope);
        if (recv === "unknown") {
          visit(object, scope);
          if (!COMMON.has(name)) {
            const candidates = methodsByName.get(name) ?? [];
            if (candidates.length > 0 && candidates.length <= 3) {
              // A getter name says little about whose getter it is.
              const guess = candidates.length === 1 && !/^(get|set|is)[A-Z]/.test(name) ? "likely" : "possible";
              for (const id of candidates) edge(scope, id, "calls", node, guess);
            }
          }
        } else if (recv !== "external") {
          const found = methodOf(recv.id, name);
          if (found) {
            edge(scope, found.id, "calls", node, found.direct ? "certain" : "likely");
            // The object may be any implementation, so a change to one of them can reach this call.
            if (!recv.isType) {
              const overrides = descendants(recv.id).map((t) => `${t}.${name}`).filter((id) => ctx.graph.node(id)?.kind === "method");
              if (overrides.length <= MAX_OVERRIDES) {
                for (const id of overrides) edge(scope, id, "calls", node, overrides.length === 1 ? "likely" : "possible");
              }
            }
          } else if (recv.isType) edge(scope, recv.id, "references", node);
          const entity = entityFor(recv.id);
          if (entity) {
            const isModel = ctx.graph.node(entity)?.kind === "model";
            edge(scope, entity, !isModel ? "references" : WRITES.test(name) ? "writes" : READS.test(name) ? "reads" : "references", node);
          }
          if (object.type !== "identifier" && object.type !== "this") visit(object, scope);
        } else if (object.type !== "identifier") {
          visit(object, scope);
        }
      }
      for (const typeArgument of children(field(node, "type_arguments"))) visit(typeArgument, scope);
      for (const arg of children(field(node, "arguments"))) visit(arg, scope);
    }

    function creation(node: Node, scope: Scope) {
      const typeNode = field(node, "type");
      const name = dotted(typeNode);
      const info = name ? resolveName(name, unit, scope.type) : undefined;
      const body = children(node).find((c) => c.type === "class_body");
      if (info) {
        const constructor = `${info.id}.new`;
        const isModel = ctx.graph.node(info.id)?.kind === "model";
        edge(scope, ctx.graph.node(constructor) ? constructor : info.id, isModel ? "writes" : "calls", node);
        if (body) edge(scope, info.id, "extends", node);
      }
      if (typeNode?.type === "generic_type") {
        for (const argument of children(children(typeNode).find((c) => c.type === "type_arguments"))) visit(argument, scope);
      }
      for (const arg of children(field(node, "arguments"))) visit(arg, scope);
      // An anonymous class runs inside the method that creates it.
      for (const member of children(body)) visit(member, scope);
    }

    function fieldAccess(node: Node, scope: Scope) {
      const object = field(node, "object")!;
      const name = field(node, "field")?.text ?? "";
      if (object.type === "this") return;
      const qualified = dotted(object);
      if (qualified && !(object.type === "identifier" && lookupVar(object.text, scope))) {
        const info = resolveName(qualified, unit, scope.type);
        if (info) {
          const constant = `${info.id}.${name}`;
          edge(scope, ctx.graph.node(constant)?.kind === "constant" ? constant : info.id, "references", node);
          return;
        }
        if (object.type === "identifier") return; // an external class, such as System.out
      }
      visit(object, scope);
    }

    function methodReference(node: Node, scope: Scope) {
      const parts = children(node);
      const target = parts[0];
      const name = parts.length > 1 && parts.at(-1)!.type === "identifier" ? parts.at(-1)!.text : null;
      if (!target) return;
      const recv = receiver(target, scope);
      if (recv !== "unknown" && recv !== "external") {
        const found = name ? methodOf(recv.id, name) : undefined;
        if (found) edge(scope, found.id, "references", node, found.direct ? "certain" : "likely");
        else if (recv.isType) edge(scope, recv.id, "references", node);
      } else if (recv === "unknown") {
        visit(target, scope);
      }
    }

    function bareName(node: Node, scope: Scope) {
      const name = node.text;
      if (scope.vars.has(name)) return;
      for (let t = scope.type; t; t = t.parent) {
        const f = t.fields.get(name);
        if (!f) continue;
        if (f.isConstant) edge(scope, symbolId(path, `${t.name}.${name}`), "references", node);
        return;
      }
      const owner = staticNames.get(name);
      if (owner && ctx.graph.node(`${owner}.${name}`)?.kind === "constant") edge(scope, `${owner}.${name}`, "references", node);
    }

    function declareLocals(node: Node, scope: Scope) {
      const type = field(node, "type");
      for (const declarator of node.childrenForFieldName("declarator")) {
        const name = field(declarator!, "name")?.text;
        if (!name) continue;
        let known = typed(type, unit, scope.type);
        const value = field(declarator!, "value");
        if (!known.id && !known.external && value?.type === "object_creation_expression") {
          known = typed(field(value, "type"), unit, scope.type);
        }
        scope.vars.set(name, known);
        if (value) visit(value, scope);
      }
      if (type) visit(type, scope);
    }

    function enterMethod(node: Node, outer: Scope, from: string) {
      const scope: Scope = { ...outer, from, vars: new Map(outer.vars) };
      for (const child of children(node)) {
        if (child.type === "formal_parameters") {
          for (const param of children(child)) {
            if (param.type === "spread_parameter") {
              const declarator = children(param).find((c) => c.type === "variable_declarator");
              const type = children(param).find((c) => c.type !== "modifiers" && c.type !== "variable_declarator");
              const name = declarator && field(declarator, "name")?.text;
              if (name) scope.vars.set(name, { external: true });
              if (type) visit(type, scope);
              continue;
            }
            const name = field(param, "name")?.text;
            const type = field(param, "type");
            if (name) scope.vars.set(name, typed(type, unit, scope.type));
            for (const part of children(param)) if (part.type === "modifiers" || part.id === type?.id) visit(part, scope);
          }
        } else if (child.type === "block" || child.type === "constructor_body") {
          visit(child, scope);
        } else {
          // Annotations, the return type and `throws` belong to the method.
          visit(child, scope);
        }
      }
    }

    function visit(node: Node, scope: Scope) {
      switch (node.type) {
        case "line_comment":
        case "block_comment":
        case "import_declaration":
        case "package_declaration":
          return;
        case "annotation":
        case "marker_annotation":
          return annotation(node, scope);
        case "method_invocation":
          return invocation(node, scope);
        case "object_creation_expression":
          return creation(node, scope);
        case "field_access":
          return fieldAccess(node, scope);
        case "method_reference":
          return methodReference(node, scope);
        case "identifier":
          return bareName(node, scope);
        case "type_identifier":
          return references(node.text, node, scope);
        case "scoped_type_identifier":
          return references(dotted(node), node, scope);
        case "local_variable_declaration":
          return declareLocals(node, scope);
        case "method_declaration":
        case "constructor_declaration":
          return enterMethod(node, scope, scope.from);
        case "enhanced_for_statement": {
          const name = field(node, "name")?.text;
          if (name) scope.vars.set(name, typed(field(node, "type"), unit, scope.type));
          for (const part of ["type", "value", "body"]) {
            const child = field(node, part);
            if (child) visit(child, scope);
          }
          return;
        }
        case "catch_formal_parameter": {
          const name = field(node, "name")?.text;
          if (name) scope.vars.set(name, { external: true });
          for (const part of children(node)) if (part.type !== "identifier") visit(part, scope);
          return;
        }
        case "resource": {
          const name = field(node, "name")?.text;
          if (name) scope.vars.set(name, typed(field(node, "type"), unit, scope.type));
          break;
        }
        case "lambda_expression": {
          const parameters = field(node, "parameters");
          const names = parameters?.type === "identifier" ? [parameters] : children(parameters).flatMap((p) => (p.type === "identifier" ? [p] : [field(p, "name")].filter(Boolean) as Node[]));
          const inner: Scope = { ...scope, vars: new Map(scope.vars) };
          for (const name of names) inner.vars.set(name.text, {});
          const body = field(node, "body");
          if (body) visit(body, inner);
          return;
        }
      }
      for (const child of children(node)) visit(child, scope);
    }

    // --- Declarations, and the routes they serve ------------------------------------------

    const mappingVerbs = (a: Node): string[] | null => {
      const name = annotationName(a);
      if (SPRING_VERBS[name]) return [SPRING_VERBS[name]];
      if (name === "RequestMapping") {
        const pair = children(field(a, "arguments")).find((c) => c.type === "element_value_pair" && field(c, "key")?.text === "method");
        const value = pair && field(pair, "value");
        const verbs = (value ? (value.type === "array_initializer" ? children(value) : [value]) : [])
          .map((v) => v.text.split(".").pop()!.toUpperCase())
          .filter((v) => JAXRS_VERBS.has(v));
        return verbs.length ? verbs : ["ANY"];
      }
      return JAXRS_VERBS.has(name) && !a.text.includes("(") ? [name] : null;
    };

    const mappingPaths = (a: Node, from: JavaType): string[] | null => {
      const args = children(field(a, "arguments"));
      if (!args.length) return [""];
      const values = args.every((c) => c.type !== "element_value_pair")
        ? args
        : args.filter((c) => ["value", "path"].includes(field(c, "key")?.text ?? "")).map((c) => field(c, "value")!);
      if (!values.length) return [""];
      const expanded = values.flatMap((v) => (v.type === "array_initializer" ? children(v) : [v]));
      const strings = expanded.map((v) => stringOf(v, from));
      return strings.some((s) => s === null) ? null : (strings as string[]);
    };

    const serve = (type: JavaType, method: { name: string; nodes: Node[] }, methodId: string) => {
      const classLevel = type.annotations.find((a) => ["RequestMapping", "Path"].includes(annotationName(a)));
      const prefixes = classLevel ? mappingPaths(classLevel, type) : [""];
      if (!prefixes) return;
      for (const node of method.nodes) {
        const annotations = modifiersOf(node).annotations;
        const jaxrsPath = annotations.find((a) => annotationName(a) === "Path");
        for (const a of annotations) {
          const verbs = mappingVerbs(a);
          if (!verbs) continue;
          // `@GET` carries no path; JAX-RS puts it on a separate `@Path`.
          const paths = JAXRS_VERBS.has(annotationName(a)) ? (jaxrsPath ? mappingPaths(jaxrsPath, type) : [""]) : mappingPaths(a, type);
          if (!paths) continue;
          for (const verb of verbs) for (const prefix of prefixes) for (const tail of paths) addRoute(ctx, verb, `${prefix}/${tail}`, methodId, path, line(a));
        }
      }
    };

    /** A field's own name is not a use of it. Only what it is initialised with is. */
    const visitMember = (member: Node, scope: Scope) => {
      if (member.type !== "field_declaration" && member.type !== "constant_declaration") return visit(member, scope);
      for (const part of children(member)) {
        if (part.type !== "variable_declarator") visit(part, scope);
        else if (field(part, "value")) visit(field(part, "value")!, scope);
      }
    };

    const visitType = (type: JavaType) => {
      const id = symbolId(path, type.name);
      const scope: Scope = { from: isTest ? file : id, type, typeId: isTest ? null : id, vars: new Map() };

      for (const a of type.annotations) visit(a, scope);
      for (const parent of parentTypes(type)) {
        const name = dotted(parent);
        const info = name ? resolveName(name, unit, type) : undefined;
        if (info) edge(scope, info.id, "extends", parent);
        if (parent.type === "generic_type") {
          for (const argument of children(children(parent).find((c) => c.type === "type_arguments"))) visit(argument, scope);
        }
      }
      for (const part of [field(type.node, "type_parameters"), type.kind === "record" ? field(type.node, "parameters") : null]) {
        if (part) visit(part, scope);
      }
      for (const member of type.members) visitMember(member, scope);

      for (const method of type.methods.values()) {
        const methodId = isTest ? file : symbolId(path, `${type.name}.${method.name}`);
        for (const node of method.nodes) enterMethod(node, scope, methodId);
        if (!isTest) serve(type, method, methodId);
      }
      type.nested.forEach(visitType);
    };
    unit.types.forEach(visitType);

    if (++done % 50 === 0) await tick();
  }
  // Other files read constants out of these trees, so they are freed only now.
  for (const unit of units) unit.tree.delete();
}
