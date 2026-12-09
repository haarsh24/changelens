import { builtinModules } from "node:module";
import { posix } from "node:path";
import { joinPath, type PackageManifest, type PathConfig } from "../manifests";

export type Resolution =
  | { kind: "file"; path: string }
  | { kind: "package"; name: string }
  | { kind: "builtin" }
  | { kind: "asset" }
  | { kind: "missing" };

const EXTENSIONS = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];
const ASSET = /\.(css|scss|sass|less|svg|png|jpe?g|gif|webp|avif|ico|json|md|mdx|html|txt|ya?ml|graphql|gql|wasm|woff2?|vue|svelte)(\?.*)?$/;
const BUILTINS = new Set(builtinModules);

export function createResolver(files: Set<string>, packages: PackageManifest[], configs: PathConfig[]) {
  function asFile(base: string): string | null {
    if (base.startsWith("..")) return null;
    if (files.has(base)) return base;
    const swapped = base.replace(/\.(m|c)?jsx?$/, "");
    for (const stem of swapped === base ? [base] : [swapped, base]) {
      for (const ext of EXTENSIONS) if (files.has(stem + ext)) return stem + ext;
    }
    for (const ext of EXTENSIONS) {
      const index = joinPath(base, `index${ext}`);
      if (files.has(index)) return index;
    }
    return null;
  }

  const nearest = <T extends { dir: string }>(items: T[], from: string) =>
    items
      .filter((item) => item.dir === "" || from.startsWith(`${item.dir}/`))
      .sort((a, b) => b.dir.length - a.dir.length)[0];

  function fromAlias(specifier: string, from: string): string | null {
    const config = nearest(configs, from);
    if (!config) return null;
    const keys = Object.keys(config.paths).sort((a, b) => b.length - a.length);
    for (const key of keys) {
      const [prefix, suffix] = key.split("*");
      const wildcard = key.includes("*");
      const hit = wildcard
        ? specifier.startsWith(prefix) && specifier.endsWith(suffix) && specifier.length >= prefix.length + suffix.length
        : specifier === key;
      if (!hit) continue;
      const middle = wildcard ? specifier.slice(prefix.length, specifier.length - suffix.length) : "";
      for (const target of config.paths[key]) {
        const found = asFile(target.replace("*", middle));
        if (found) return found;
      }
    }
    return config.baseUrl !== null ? asFile(joinPath(config.baseUrl, specifier)) : null;
  }

  function exportTarget(value: unknown): string | null {
    if (typeof value === "string") return value;
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      for (const key of ["source", "import", "types", "default", "require", "node"]) {
        const found = exportTarget(record[key]);
        if (found) return found;
      }
    }
    return null;
  }

  function inWorkspace(pkg: PackageManifest, rest: string): string | null {
    const tries: string[] = [];
    const exportsField = pkg.exports;
    const key = rest ? `./${rest}` : ".";
    const direct =
      typeof exportsField === "string" && !rest
        ? exportsField
        : exportTarget((exportsField as Record<string, unknown> | undefined)?.[key]) ??
          (!rest ? exportTarget(exportsField) : null);
    if (direct) tries.push(direct, direct.replace(/(^|\.\/)dist\//, "$1src/"));
    if (rest) tries.push(rest, `src/${rest}`);
    else {
      if (pkg.main) tries.push(pkg.main, pkg.main.replace(/(^|\.\/)dist\//, "$1src/"));
      tries.push("src/index", "index");
    }
    for (const candidate of tries) {
      const found = asFile(joinPath(pkg.dir, candidate));
      if (found) return found;
    }
    return null;
  }

  return function resolve(specifier: string, from: string): Resolution {
    if (ASSET.test(specifier)) return { kind: "asset" };
    if (specifier.startsWith("node:") || BUILTINS.has(specifier.split("/")[0])) return { kind: "builtin" };
    if (/^(virtual|astro|bun|data|https?):/.test(specifier)) return { kind: "builtin" };

    if (specifier === "." || specifier === ".." || specifier.startsWith("./") || specifier.startsWith("../")) {
      const dir = posix.dirname(from);
      const found = asFile(joinPath(dir === "." ? "" : dir, specifier));
      return found ? { kind: "file", path: found } : { kind: "missing" };
    }

    const aliased = fromAlias(specifier, from);
    if (aliased) return { kind: "file", path: aliased };

    const parts = specifier.split("/");
    const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
    const workspace = packages.find((p) => p.name === name);
    if (workspace) {
      const found = inWorkspace(workspace, specifier.slice(name.length + 1));
      if (found) return { kind: "file", path: found };
    }
    // "@/x", "~/x" and "#x" are local aliases we could not resolve, not packages.
    if (/^(@\/|~|#|\/)/.test(specifier)) return { kind: "missing" };
    return { kind: "package", name };
  };
}
