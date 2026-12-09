import { existsSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser, type Node, type Tree } from "web-tree-sitter";
import type { SourceFile } from "../scan";

let parserPromise: Promise<Parser> | null = null;

// Found by walking up to node_modules, not with require.resolve: a bundler would follow that
// and try to compile the grammar.
function grammarPath(): string {
  for (const start of [dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
    for (let dir = start; ; dir = dirname(dir)) {
      const file = join(/* turbopackIgnore: true */ dir, "node_modules/tree-sitter-python/tree-sitter-python.wasm");
      if (existsSync(file)) return file;
      if (dir === dirname(dir)) break;
    }
  }
  throw new Error("The Python grammar file is missing.");
}

export function pythonParser(): Promise<Parser> {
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
  (node?.namedChildren.filter((c) => c !== null && c.type !== "comment") as Node[]) ?? [];

export const field = (node: Node, name: string) => node.childForFieldName(name);
export const line = (node: Node) => node.startPosition.row + 1;

export const stringValue = (node: Node | null | undefined): string | null => {
  if (!node || node.type !== "string") return null;
  if (children(node).some((c) => c.type === "interpolation")) return null;
  return children(node).filter((c) => c.type === "string_content").map((c) => c.text).join("");
};

export interface RawImport {
  /** "import a.b" has no name; "from a import b" does. */
  module: string;
  level: number;
  name?: string;
  local: string;
  star?: boolean;
  line: number;
}

export function readImport(node: Node): RawImport[] {
  if (node.type === "import_statement") {
    return node.childrenForFieldName("name").map((entry) => {
      const aliased = entry!.type === "aliased_import";
      const module = aliased ? field(entry!, "name")!.text : entry!.text;
      const local = aliased ? field(entry!, "alias")!.text : module.split(".")[0];
      return { module, level: 0, local, line: line(node) };
    });
  }
  const moduleNode = field(node, "module_name");
  if (!moduleNode) return [];
  let level = 0;
  let module = moduleNode.text;
  if (moduleNode.type === "relative_import") {
    level = (/^\.+/.exec(moduleNode.text)?.[0].length) ?? 0;
    module = moduleNode.text.slice(level);
  }
  if (children(node).some((c) => c.type === "wildcard_import")) {
    return [{ module, level, local: "*", star: true, line: line(node) }];
  }
  return node.childrenForFieldName("name").map((entry) => {
    const aliased = entry!.type === "aliased_import";
    const name = aliased ? field(entry!, "name")!.text : entry!.text;
    return { module, level, name, local: aliased ? field(entry!, "alias")!.text : name, line: line(node) };
  });
}

export interface PyDefinition {
  name: string;
  kind: "function" | "class" | "constant";
  node: Node;
  decorators: Node[];
  methods: Map<string, { node: Node; decorators: Node[] }>;
}

export interface PyModule {
  source: SourceFile;
  tree: Tree;
  definitions: Map<string, PyDefinition>;
  imports: RawImport[];
  /** Statements outside any definition. */
  other: Node[];
}

function unwrap(node: Node): { definition: Node; decorators: Node[] } {
  if (node.type !== "decorated_definition") return { definition: node, decorators: [] };
  return {
    definition: field(node, "definition")!,
    decorators: children(node).filter((c) => c.type === "decorator"),
  };
}

export function readModule(source: SourceFile, tree: Tree): PyModule {
  const module: PyModule = { source, tree, definitions: new Map(), imports: [], other: [] };

  function statement(node: Node) {
    const { definition, decorators } = unwrap(node);
    const type = definition.type;
    if (type === "import_statement" || type === "import_from_statement") {
      module.imports.push(...readImport(definition));
      return;
    }
    if (type === "function_definition" || type === "class_definition") {
      const name = field(definition, "name")!.text;
      const entry: PyDefinition = {
        name,
        kind: type === "class_definition" ? "class" : "function",
        node: definition,
        decorators,
        methods: new Map(),
      };
      if (entry.kind === "class") {
        for (const member of children(field(definition, "body"))) {
          const inner = unwrap(member);
          if (inner.definition.type === "function_definition") {
            entry.methods.set(field(inner.definition, "name")!.text, {
              node: inner.definition,
              decorators: inner.decorators,
            });
          }
        }
      }
      module.definitions.set(name, entry);
      return;
    }
    // `if TYPE_CHECKING:` and `try:` blocks still declare module-level names.
    if (type === "if_statement" || type === "try_statement") {
      const visit = (n: Node) => {
        for (const child of children(n)) {
          if (child.type === "block" || /clause$/.test(child.type)) visit(child);
          else if (/^(import|function|class|decorated)/.test(child.type)) statement(child);
          else module.other.push(child);
        }
      };
      visit(definition);
      return;
    }
    const assignment = type === "expression_statement" ? children(definition)[0] : null;
    if (assignment?.type === "assignment") {
      const left = field(assignment, "left");
      if (left?.type === "identifier" && !left.text.startsWith("__")) {
        module.definitions.set(left.text, {
          name: left.text,
          kind: "constant",
          node: assignment,
          decorators: [],
          methods: new Map(),
        });
        return;
      }
    }
    module.other.push(definition);
  }

  for (const child of children(tree.rootNode)) statement(child);
  return module;
}

/** Maps dotted module names to files, from the repo root, src/ and package parents. */
export function moduleIndex(paths: string[]) {
  const packages = new Set(paths.filter((p) => posix.basename(p) === "__init__.py").map((p) => posix.dirname(p)));
  const roots = new Set<string>(["", "src"]);
  for (const dir of packages) {
    const parent = posix.dirname(dir);
    if (!packages.has(parent)) roots.add(parent === "." ? "" : parent);
  }
  const index = new Map<string, string>();
  for (const root of [...roots].sort((a, b) => a.length - b.length)) {
    for (const path of paths) {
      if (root && !path.startsWith(`${root}/`)) continue;
      const dotted = path
        .slice(root ? root.length + 1 : 0)
        .replace(/\.py$/, "")
        .replace(/(^|\/)__init__$/, "")
        .replaceAll("/", ".");
      if (dotted && !index.has(dotted)) index.set(dotted, path);
    }
  }
  return index;
}

export const STDLIB = new Set(
  ("__future__ abc aifc argparse array ast asyncio atexit base64 bdb binascii bisect builtins bz2 calendar cmath cmd code codecs " +
    "collections colorsys compileall concurrent configparser contextlib contextvars copy copyreg cProfile csv ctypes curses " +
    "dataclasses datetime dbm decimal difflib dis doctest email encodings enum errno faulthandler fcntl filecmp fileinput fnmatch " +
    "fractions ftplib functools gc getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http imaplib importlib " +
    "inspect io ipaddress itertools json keyword linecache locale logging lzma mailbox marshal math mimetypes mmap modulefinder " +
    "multiprocessing netrc numbers operator optparse os pathlib pdb pickle pickletools pkgutil platform plistlib poplib posix " +
    "posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc queue quopri random re readline reprlib resource rlcompleter " +
    "runpy sched secrets select selectors shelve shlex shutil signal site smtplib socket socketserver sqlite3 ssl stat statistics " +
    "string stringprep struct subprocess symtable sys sysconfig syslog tabnanny tarfile tempfile termios test textwrap threading " +
    "time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle types typing unicodedata unittest urllib " +
    "uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo").split(" "),
);

export const PYPI_NAMES: Record<string, string> = {
  yaml: "pyyaml",
  PIL: "pillow",
  cv2: "opencv-python",
  sklearn: "scikit-learn",
  bs4: "beautifulsoup4",
  dotenv: "python-dotenv",
  jwt: "pyjwt",
  dateutil: "python-dateutil",
  psycopg2: "psycopg2-binary",
};
