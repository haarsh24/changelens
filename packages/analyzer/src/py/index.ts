import { posix } from "node:path";
import type { Node } from "web-tree-sitter";
import type { Confidence, EdgeKind, GraphNode } from "@changelens/shared";
import { fileId, hash, symbolId } from "../builder";
import { addEnv, addPackage, type Context } from "../context";
import { addRoute } from "../routes";
import type { SourceFile } from "../scan";
import {
  children,
  field,
  line,
  moduleIndex,
  PYPI_NAMES,
  pythonParser,
  type PyModule,
  type RawImport,
  readImport,
  readModule,
  STDLIB,
  stringValue,
} from "./parse";

type Binding = { type: "symbol"; id: string } | { type: "module"; path: string; dotted: string } | { type: "external" };

const COMMON = new Set([
  "get", "set", "add", "append", "extend", "update", "pop", "remove", "delete", "items", "keys", "values", "join",
  "split", "strip", "format", "replace", "read", "write", "close", "open", "run", "save", "create", "filter",
  "all", "first", "count", "commit", "execute", "send", "start", "stop", "load", "dump", "loads", "dumps", "copy",
]);

const READS = /(^|\.)(query|select|get|get_or_404|scalars|scalar|exists|join)$/;
const WRITES = /(^|\.)(insert|update|delete|add|add_all|merge|bulk_save_objects|bulk_insert_mappings)$/;

const text = (node: Node | null | undefined) => node?.text.replace(/\s+/g, " ") ?? "";

function functionShape(node: Node): Partial<GraphNode> {
  const params = children(field(node, "parameters")).map((p) => {
    const name = field(p, "name")?.text ?? (p.type === "identifier" ? p.text : children(p)[0]?.text ?? p.text);
    const type = field(p, "type");
    const optional = /default_parameter|splat/.test(p.type) || name.startsWith("*") ? "?" : "";
    return `${name}${optional}${type ? `: ${text(type)}` : ""}`;
  });
  const returns = text(field(node, "return_type"));
  const code = (n: Node): string =>
    n.type === "comment" ? "" : n.childCount ? n.children.map((c) => code(c!)).join(" ") : n.text;
  return {
    params,
    returns,
    sigHash: hash(`${text(field(node, "parameters"))}:${returns}`),
    bodyHash: hash(code(field(node, "body")!)),
  };
}

function isModel(node: Node): boolean {
  const bases = children(field(node, "superclasses")).map((c) => c.text);
  const body = field(node, "body")?.text ?? "";
  return (
    /^\s*__tablename__\s*=/m.test(body) ||
    bases.some((b) => b === "db.Model" || b === "models.Model" || b === "table=True")
  );
}

export async function analyzePython(ctx: Context, sources: SourceFile[], tick: () => Promise<void>) {
  if (!sources.length) return;
  const parser = await pythonParser();
  const modules = new Map<string, PyModule>();
  const index = moduleIndex(sources.map((s) => s.path));
  const methodsByName = new Map<string, string[]>();
  const bases = new Map<string, string[]>();
  const topLevel = new Set([...index.keys()].map((k) => k.split(".")[0]));

  // Pass 1: declare every symbol.
  for (const source of sources) {
    const tree = parser.parse(source.content)!;
    if (tree.rootNode.hasError) ctx.parseErrors.push(source.path);
    const module = readModule(source, tree);
    modules.set(source.path, module);
    const file = ctx.graph.node(fileId(source.path))!;
    file.bodyHash = hash(module.other.map((n) => text(n)).join("\n"));
    if (source.isTest) continue;

    for (const definition of module.definitions.values()) {
      const id = symbolId(source.path, definition.name);
      const model = definition.kind === "class" && isModel(definition.node);
      const shape: Partial<GraphNode> =
        definition.kind === "function"
          ? functionShape(definition.node)
          : definition.kind === "class"
            ? {
                sigHash: hash(text(field(definition.node, "superclasses"))),
                bodyHash: hash(
                  children(field(definition.node, "body"))
                    .filter((c) => !/function_definition|decorated_definition/.test(c.type))
                    .map((c) => text(c))
                    .join("\n"),
                ),
              }
            : { sigHash: hash(""), bodyHash: hash(text(definition.node)) };
      ctx.graph.addNode({
        id,
        kind: model ? "model" : definition.kind,
        name: definition.name,
        path: source.path,
        line: line(definition.node),
        parentId: file.id,
        exported: !definition.name.startsWith("_"),
        ...shape,
      });
      for (const [name, method] of definition.methods) {
        const methodId = symbolId(source.path, `${definition.name}.${name}`);
        ctx.graph.addNode({
          id: methodId,
          kind: "method",
          name: `${definition.name}.${name}`,
          path: source.path,
          line: line(method.node),
          parentId: id,
          exported: !name.startsWith("_"),
          ...functionShape(method.node),
        });
        if (!name.startsWith("__")) methodsByName.set(name, [...(methodsByName.get(name) ?? []), methodId]);
      }
    }
  }

  // Module resolution, including re-exports through __init__.py.
  const dottedFor = (imported: RawImport, from: string) => {
    if (!imported.level) return imported.module;
    const parts = posix.dirname(from).split("/").filter((p) => p !== ".");
    const base = parts.slice(0, parts.length - (imported.level - 1));
    return [...base, ...imported.module.split(".").filter(Boolean)].join(".");
  };
  const fileFor = (dotted: string, relative: boolean): string | undefined => {
    if (!relative) return index.get(dotted);
    const path = dotted.replaceAll(".", "/");
    const candidates = path ? [`${path}.py`, `${path}/__init__.py`] : ["__init__.py"];
    return candidates.find((c) => modules.has(c));
  };

  function exported(path: string, name: string, depth = 0): Binding | undefined {
    const module = modules.get(path);
    if (!module || depth > 5) return undefined;
    if (module.definitions.has(name)) {
      const id = symbolId(path, name);
      return ctx.graph.node(id) ? { type: "symbol", id } : undefined;
    }
    for (const imported of module.imports) {
      if (!imported.star && imported.local !== name) continue;
      const found = bind(imported.star ? { ...imported, name, local: name, star: false } : imported, path, depth + 1);
      if (found && found.type !== "external") return found;
    }
    return undefined;
  }

  function bind(imported: RawImport, from: string, depth = 0): Binding | undefined {
    const dotted = dottedFor(imported, from);
    const relative = imported.level > 0;
    if (imported.name === undefined) {
      // "import a.b" binds "a"; an alias binds the whole module.
      const full = imported.local === dotted.split(".")[0] ? imported.local : dotted;
      const path = fileFor(full, relative) ?? fileFor(dotted, relative);
      return path ? { type: "module", path, dotted: full } : { type: "external" };
    }
    const base = fileFor(dotted, relative);
    if (base) {
      const found = exported(base, imported.name, depth);
      if (found) return found;
    }
    const joined = [dotted, imported.name].filter(Boolean).join(".");
    const submodule = fileFor(joined, relative);
    if (submodule) return { type: "module", path: submodule, dotted: joined };
    return base ? { type: "module", path: base, dotted } : { type: "external" };
  }

  // Classes and their parents, for inherited methods.
  for (const module of modules.values()) {
    for (const definition of module.definitions.values()) {
      if (definition.kind !== "class") continue;
      const id = symbolId(module.source.path, definition.name);
      const parents: string[] = [];
      for (const base of children(field(definition.node, "superclasses"))) {
        if (base.type !== "identifier") continue;
        const imported = module.imports.find((i) => i.local === base.text);
        const found = module.definitions.has(base.text)
          ? ({ type: "symbol", id: symbolId(module.source.path, base.text) } as Binding)
          : imported && bind(imported, module.source.path);
        if (found?.type === "symbol") parents.push(found.id);
      }
      bases.set(id, parents);
    }
  }

  function methodOf(classId: string, name: string, depth = 0): string | undefined {
    const direct = classId.replace(/$/, `.${name}`);
    if (ctx.graph.node(direct)) return direct;
    if (depth > 5) return undefined;
    for (const parent of bases.get(classId) ?? []) {
      const found = methodOf(parent, name, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  // Router prefixes: `APIRouter(prefix=...)`, `Blueprint(url_prefix=...)`, include/register calls.
  const ownPrefix = new Map<string, string>();
  const mounts = new Map<string, { parent: string; prefix: string }>();
  const pending: { method: string; path: string; router: string; handler: string; file: string; line: number }[] = [];
  const keyword = (call: Node, names: string[]) => {
    for (const arg of children(field(call, "arguments"))) {
      if (arg.type === "keyword_argument" && names.includes(field(arg, "name")!.text)) return field(arg, "value");
    }
    return null;
  };

  // Pass 2: link uses to declarations.
  let done = 0;
  for (const module of modules.values()) {
    const { path, isTest } = module.source;
    const file = fileId(path);
    const moduleBindings = new Map<string, Binding>();

    const registerImport = (imported: RawImport, into: Map<string, Binding>, from: string) => {
      const found = bind(imported, path);
      const dotted = dottedFor(imported, path);
      const first = (imported.level ? dotted : imported.module).split(".")[0];
      ctx.imports.total++;
      if (found && found.type !== "external") {
        ctx.imports.resolved++;
        if (imported.star) {
          if (found.type === "module") {
            ctx.graph.addEdge({ from, to: fileId(found.path), kind: "imports", file: path, line: imported.line });
          }
          return;
        }
        into.set(imported.local, found);
        const to = found.type === "symbol" ? found.id : fileId(found.path);
        const reexport = posix.basename(path) === "__init__.py";
        ctx.graph.addEdge({ from, to, kind: "imports", reexport, file: path, line: imported.line });
        return;
      }
      into.set(imported.local, { type: "external" });
      if (imported.level || topLevel.has(first)) return; // looked local but was not found
      ctx.imports.resolved++;
      if (!STDLIB.has(first)) addPackage(ctx, "pypi", PYPI_NAMES[first] ?? first.toLowerCase().replaceAll("_", "-"), file, path, imported.line);
    };

    for (const imported of module.imports) registerImport(imported, moduleBindings, file);
    for (const definition of module.definitions.values()) {
      const id = symbolId(path, definition.name);
      if (ctx.graph.node(id)) moduleBindings.set(definition.name, { type: "symbol", id });
    }

    const routerKey = (node: Node): string | null => {
      if (node.type === "identifier") {
        const binding = moduleBindings.get(node.text);
        return binding?.type === "symbol" ? binding.id : symbolId(path, node.text);
      }
      if (node.type === "attribute") {
        const object = moduleBindings.get(field(node, "object")!.text);
        return object?.type === "module" ? symbolId(object.path, field(node, "attribute")!.text) : null;
      }
      return null;
    };

    for (const definition of module.definitions.values()) {
      if (definition.kind !== "constant") continue;
      const value = field(definition.node, "right");
      if (value?.type !== "call" || !/(APIRouter|Blueprint)$/.test(text(field(value, "function")))) continue;
      const prefix = stringValue(keyword(value, ["prefix", "url_prefix"]));
      if (prefix) ownPrefix.set(symbolId(path, definition.name), prefix);
    }

    interface Scope {
      from: string;
      classId?: string;
      locals: Set<string>;
      bindings: Map<string, Binding>;
      types: Map<string, string>;
    }

    const lookup = (name: string, scope: Scope): Binding | undefined => {
      if (scope.bindings.has(name)) return scope.bindings.get(name);
      if (scope.locals.has(name)) return undefined;
      return moduleBindings.get(name);
    };

    const edge = (scope: Scope, to: string, kind: EdgeKind, node: Node, confidence: Confidence = "certain") => {
      if (to === scope.from || to === scope.classId) return;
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

    /** How a model class is being used at this point. */
    const modelUse = (node: Node): EdgeKind => {
      const parent = node.parent;
      if (parent?.type === "call" && field(parent, "function")?.id === node.id) return "writes";
      let kind: EdgeKind = "references";
      for (let up: Node | null = node.parent; up && !/statement$|^block$/.test(up.type); up = up.parent) {
        if (up.type === "call") {
          const callee = text(field(up, "function"));
          if (WRITES.test(callee)) return "writes";
          if (READS.test(callee)) kind = "reads";
        }
        if (up.type === "attribute" && field(up, "attribute")?.text === "query") kind = "reads";
      }
      return kind;
    };

    const use = (scope: Scope, id: string, node: Node, confidence: Confidence = "certain") => {
      const target = ctx.graph.node(id);
      if (!target) return;
      const parent = node.parent;
      const called = parent?.type === "call" && field(parent, "function")?.id === node.id;
      if (target.kind === "model") return edge(scope, id, modelUse(node), node, confidence);
      if (parent?.type === "argument_list" && parent.parent?.type === "class_definition") {
        return edge(scope, id, "extends", node, confidence);
      }
      edge(scope, id, called ? "calls" : "references", node, confidence);
    };

    function attribute(node: Node, scope: Scope) {
      const object = field(node, "object")!;
      const name = field(node, "attribute")!;
      const called = node.parent?.type === "call" && field(node.parent, "function")?.id === node.id;

      if (object.type === "identifier" && (object.text === "self" || object.text === "cls") && scope.classId) {
        const method = methodOf(scope.classId, name.text);
        if (method) use(scope, method, node);
        return;
      }
      // module.function, package.module.function
      for (const [local, binding] of [...scope.bindings, ...moduleBindings]) {
        if (binding.type !== "module" || scope.locals.has(local)) continue;
        const prefix = object.text;
        if (prefix !== local && !prefix.startsWith(`${local}.`)) continue;
        const target = prefix === local ? binding.path : index.get(prefix);
        const found = target ? exported(target, name.text) : undefined;
        if (found?.type === "symbol") return use(scope, found.id, node);
      }
      if (object.type === "identifier") {
        const binding = lookup(object.text, scope);
        if (binding?.type === "external") return;
        const typed = scope.types.get(object.text);
        const classId = typed ?? (binding?.type === "symbol" ? binding.id : undefined);
        if (classId) {
          const method = methodOf(classId, name.text);
          if (method) {
            use(scope, method, node, typed ? "likely" : "certain");
            if (!typed) visit(object, scope);
            return;
          }
        }
      }
      visit(object, scope);
      if (!called || COMMON.has(name.text) || name.text.startsWith("__")) return;
      if (object.type === "identifier" && (scope.types.has(object.text) || moduleBindings.get(object.text))) return;
      const candidates = methodsByName.get(name.text) ?? [];
      if (candidates.length && candidates.length <= 3) {
        for (const id of candidates) edge(scope, id, "calls", node, candidates.length === 1 ? "likely" : "possible");
      }
    }

    function envRead(node: Node, scope: Scope) {
      if (node.type === "subscript" && text(field(node, "value")) === "os.environ") {
        const name = stringValue(field(node, "subscript"));
        if (name) addEnv(ctx, name, scope.from, path, line(node));
      }
      if (node.type === "call" && /^(os\.getenv|os\.environ\.get|getenv)$/.test(text(field(node, "function")))) {
        const name = stringValue(children(field(node, "arguments"))[0]);
        if (name) addEnv(ctx, name, scope.from, path, line(node));
      }
    }

    function localNames(node: Node, scope: Scope) {
      const targets = (target: Node | null) => {
        if (!target) return;
        if (target.type === "identifier") scope.locals.add(target.text);
        else if (/pattern|tuple|list/.test(target.type)) children(target).forEach(targets);
      };
      const globals = new Set<string>();
      const walk = (n: Node) => {
        if (n.type === "global_statement") children(n).forEach((c) => globals.add(c.text));
        if (n.type === "assignment" || n.type === "for_statement" || n.type === "for_in_clause") {
          targets(field(n, "left"));
          const left = field(n, "left");
          const right = field(n, "right");
          if (n.type === "assignment" && left?.type === "identifier" && right?.type === "call") {
            const callee = field(right, "function")!;
            const binding = callee.type === "identifier" ? lookup(callee.text, scope) : undefined;
            if (binding?.type === "symbol" && /class|model/.test(ctx.graph.node(binding.id)?.kind ?? "")) {
              scope.types.set(left.text, binding.id);
            }
          }
        }
        if (n.type === "as_pattern") targets(children(field(n, "alias"))[0] ?? field(n, "alias"));
        children(n).forEach(walk);
      };
      walk(node);
      globals.forEach((g) => scope.locals.delete(g));
    }

    function enterFunction(node: Node, scope: Scope) {
      const inner: Scope = {
        ...scope,
        locals: new Set(scope.locals),
        bindings: new Map(scope.bindings),
        types: new Map(scope.types),
      };
      for (const param of children(field(node, "parameters"))) {
        const name = param.type === "identifier" ? param : (field(param, "name") ?? children(param)[0]);
        if (name) inner.locals.add(name.text.replace(/^\*+/, ""));
        const type = field(param, "type");
        if (type) visit(type, scope);
        const value = field(param, "value");
        if (value) visit(value, scope);
        const binding = type ? moduleBindings.get(type.text) : undefined;
        if (name && binding?.type === "symbol") inner.types.set(name.text, binding.id);
      }
      const returns = field(node, "return_type");
      if (returns) visit(returns, scope);
      localNames(field(node, "body")!, inner);
      visit(field(node, "body")!, inner);
    }

    function visit(node: Node, scope: Scope) {
      switch (node.type) {
        case "import_statement":
        case "import_from_statement":
          for (const imported of readImport(node)) registerImport(imported, scope.bindings, scope.from);
          return;
        case "function_definition":
          return enterFunction(node, scope);
        case "keyword_argument":
          return visit(field(node, "value")!, scope);
        case "attribute":
          return attribute(node, scope);
        case "identifier": {
          const binding = lookup(node.text, scope);
          if (binding?.type === "symbol") use(scope, binding.id, node);
          return;
        }
      }
      envRead(node, scope);
      for (const child of children(node)) visit(child, scope);
    }

    const rootScope = (from: string, classId?: string): Scope => ({
      from,
      classId,
      locals: new Set(),
      bindings: new Map(),
      types: new Map(),
    });

    const decorate = (decorators: Node[], handler: string) => {
      for (const decorator of decorators) {
        const call = children(decorator)[0];
        if (call?.type !== "call") continue;
        const callee = field(call, "function")!;
        if (callee.type !== "attribute") continue;
        const verb = field(callee, "attribute")!.text;
        const url = stringValue(children(field(call, "arguments"))[0]);
        if (url === null || !url.startsWith("/")) continue;
        const router = routerKey(field(callee, "object")!);
        if (!router) continue;
        let methods: string[] = [];
        if (/^(get|post|put|patch|delete|head|options)$/.test(verb)) methods = [verb.toUpperCase()];
        else if (verb === "route" || verb === "api_route") {
          const list = keyword(call, ["methods"]);
          methods = list ? children(list).map((m) => stringValue(m)?.toUpperCase() ?? "").filter(Boolean) : ["GET"];
        }
        for (const method of methods) {
          pending.push({ method, path: url, router, handler, file: path, line: line(decorator) });
        }
      }
    };

    for (const definition of module.definitions.values()) {
      const id = isTest ? file : symbolId(path, definition.name);
      for (const decorator of definition.decorators) visit(decorator, rootScope(id));
      if (definition.kind === "function") {
        if (!isTest) decorate(definition.decorators, id);
        enterFunction(definition.node, rootScope(id));
      } else if (definition.kind === "class") {
        const superclasses = field(definition.node, "superclasses");
        if (superclasses) visit(superclasses, rootScope(id, id));
        for (const member of children(field(definition.node, "body"))) {
          if (!/function_definition|decorated_definition/.test(member.type)) visit(member, rootScope(id, id));
        }
        for (const [name, method] of definition.methods) {
          const methodId = isTest ? file : symbolId(path, `${definition.name}.${name}`);
          for (const decorator of method.decorators) visit(decorator, rootScope(methodId, id));
          enterFunction(method.node, rootScope(methodId, id));
        }
      } else {
        const right = field(definition.node, "right");
        if (right) visit(right, rootScope(id));
      }
    }

    for (const statement of module.other) {
      const scope = rootScope(file);
      visit(statement, scope);
      const call = statement.type === "expression_statement" ? children(statement)[0] : null;
      if (call?.type !== "call") continue;
      const callee = field(call, "function")!;
      if (callee.type !== "attribute" || !/^(include_router|register_blueprint)$/.test(field(callee, "attribute")!.text)) continue;
      const child = children(field(call, "arguments"))[0];
      const key = child ? routerKey(child) : null;
      const parent = routerKey(field(callee, "object")!);
      if (key && parent) mounts.set(key, { parent, prefix: stringValue(keyword(call, ["prefix", "url_prefix"])) ?? "" });
    }

    if (++done % 50 === 0) await tick();
  }

  const prefixOf = (router: string) => {
    let prefix = ownPrefix.get(router) ?? "";
    const seen = new Set<string>();
    let key = router;
    while (mounts.has(key) && !seen.has(key)) {
      seen.add(key);
      const mount = mounts.get(key)!;
      key = mount.parent;
      prefix = (ownPrefix.get(key) ?? "") + mount.prefix + prefix;
    }
    return prefix;
  };
  for (const route of pending) {
    addRoute(ctx, route.method, prefixOf(route.router) + route.path, route.handler, route.file, route.line);
  }
  for (const module of modules.values()) module.tree.delete();
}
