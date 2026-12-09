import { posix } from "node:path";
import ts from "typescript";

export interface PackageManifest {
  dir: string;
  name?: string;
  dependencies: Record<string, string>;
  main?: string;
  exports?: unknown;
}

export interface PathConfig {
  dir: string;
  baseUrl: string | null;
  paths: Record<string, string[]>;
}

const dirOf = (path: string) => {
  const dir = posix.dirname(path);
  return dir === "." ? "" : dir;
};

export const joinPath = (...parts: string[]) => {
  const joined = posix.join(...parts.filter((p) => p !== ""));
  return joined === "." ? "" : joined;
};

/** Parses JSON with comments. This reads text; it never loads or runs the file. */
function parseJson(path: string, text: string): any {
  return ts.parseConfigFileTextToJson(path, text).config ?? {};
}

export function readPackageManifests(manifests: Map<string, string>): PackageManifest[] {
  const out: PackageManifest[] = [];
  for (const [path, text] of manifests) {
    if (posix.basename(path) !== "package.json") continue;
    const json = parseJson(path, text);
    out.push({
      dir: dirOf(path),
      name: typeof json.name === "string" ? json.name : undefined,
      dependencies: { ...json.peerDependencies, ...json.devDependencies, ...json.dependencies },
      main: typeof json.main === "string" ? json.main : undefined,
      exports: json.exports,
    });
  }
  return out;
}

export function readPathConfigs(manifests: Map<string, string>): PathConfig[] {
  const raw = new Map<string, any>();
  for (const [path, text] of manifests) {
    if (/(^|\/)(tsconfig[^/]*|jsconfig)\.json$/.test(path)) raw.set(path, parseJson(path, text));
  }

  // Follow relative `extends` inside the repo only.
  function options(path: string, seen: Set<string>): { baseUrl: string | null; paths: Record<string, string[]> | null; pathsDir: string } {
    const json = raw.get(path) ?? {};
    const dir = dirOf(path);
    let inherited = { baseUrl: null as string | null, paths: null as Record<string, string[]> | null, pathsDir: dir };
    for (const ext of ([] as unknown[]).concat(json.extends ?? [])) {
      if (typeof ext !== "string" || !ext.startsWith(".")) continue;
      let target = joinPath(dir, ext);
      if (!raw.has(target)) target = `${target}.json`;
      if (raw.has(target) && !seen.has(target)) {
        seen.add(target);
        inherited = options(target, seen);
      }
    }
    const own = json.compilerOptions ?? {};
    const baseUrl = typeof own.baseUrl === "string" ? joinPath(dir, own.baseUrl) : inherited.baseUrl;
    return { baseUrl, paths: own.paths ?? inherited.paths, pathsDir: own.paths ? dir : inherited.pathsDir };
  }

  const out: PathConfig[] = [];
  for (const path of [...raw.keys()].sort((a, b) => a.length - b.length)) {
    const { baseUrl, paths, pathsDir } = options(path, new Set([path]));
    if (baseUrl === null && !paths) continue;
    const root = baseUrl ?? pathsDir;
    const mapped: Record<string, string[]> = {};
    for (const [key, targets] of Object.entries(paths ?? {})) {
      mapped[key] = (targets as string[]).map((t) => joinPath(root, t));
    }
    out.push({ dir: dirOf(path), baseUrl, paths: mapped });
  }
  return out;
}

export function readVersions(manifests: Map<string, string>): Map<string, string> {
  const versions = new Map<string, string>();
  for (const pkg of readPackageManifests(manifests)) {
    for (const [name, version] of Object.entries(pkg.dependencies)) versions.set(`npm:${name}`, String(version));
  }
  const python = (spec: string) => {
    const match = /^\s*([A-Za-z0-9_.-]+)\s*(?:\[[^\]]*\])?\s*([<>=!~^].*)?$/.exec(spec.split(";")[0].split("#")[0]);
    if (match) versions.set(`pypi:${match[1].toLowerCase().replace(/_/g, "-")}`, match[2]?.trim() ?? "");
  };
  for (const [path, text] of manifests) {
    const name = posix.basename(path);
    if (/^requirements.*\.txt$/.test(name)) {
      for (const line of text.split("\n")) if (!line.trim().startsWith("-")) python(line);
    }
    if (name === "pyproject.toml") {
      const list = /^dependencies\s*=\s*\[([\s\S]*?)^\]/m.exec(text)?.[1] ?? "";
      for (const match of list.matchAll(/["']([^"']+)["']/g)) python(match[1]);
      const poetry = /^\[tool\.poetry\.dependencies\]([\s\S]*?)(?:^\[|(?![\s\S]))/m.exec(text)?.[1] ?? "";
      for (const match of poetry.matchAll(/^([A-Za-z0-9_.-]+)\s*=\s*["']?([^"'\n{]*)/gm)) {
        if (match[1] !== "python") versions.set(`pypi:${match[1].toLowerCase()}`, match[2].trim());
      }
    }
  }
  const maven = (group: string, version: string | undefined) => {
    // A version that comes from a property or a parent cannot be read from this file alone.
    if (group && version && !version.includes("$")) versions.set(`maven:${group}`, version);
  };
  for (const [path, text] of manifests) {
    const name = posix.basename(path);
    if (name === "pom.xml") {
      for (const block of text.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
        const tag = (t: string) => new RegExp(`<${t}>\\s*([^<]+?)\\s*</${t}>`).exec(block[1])?.[1];
        maven(tag("groupId") ?? "", tag("version"));
      }
    }
    if (/^build\.gradle(\.kts)?$/.test(name)) {
      for (const match of text.matchAll(/["']([\w.-]+):([\w.-]+):([^"':$]+)["']/g)) maven(match[1], match[3]);
    }
  }
  return versions;
}
