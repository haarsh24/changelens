import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { isSafeSubfolder, LIMITS } from "@changelens/shared";

export type Language = "ts" | "js" | "py" | "java";

export interface SourceFile {
  path: string;
  content: string;
  language: Language;
  isTest: boolean;
}

export interface ScanResult {
  sources: SourceFile[];
  /** package.json, tsconfig, requirements.txt, pyproject.toml, pom.xml, build.gradle, schema.prisma - read as text only. */
  manifests: Map<string, string>;
  skipped: Map<string, number>;
  unsupported: Map<string, number>;
  totalFiles: number;
}

/** A problem with the repository that the person who chose it can act on. */
export class ScanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScanError";
  }
}

export class RepoTooLarge extends ScanError {}

const SKIP_DIRS = new Set([
  "node_modules", "vendor", "dist", "build", "out", "coverage", "target", "site-packages",
  "__pycache__", "venv", "__generated__", "generated", "bower_components",
]);

const LANGUAGES: Record<string, Language> = {
  ts: "ts", tsx: "ts", mts: "ts", cts: "ts",
  js: "js", jsx: "js", mjs: "js", cjs: "js",
  py: "py",
  java: "java",
};

const UNSUPPORTED = new Set([
  "go", "rs", "kt", "rb", "php", "c", "cc", "cpp", "h", "hpp", "cs", "swift", "scala",
  "vue", "svelte", "dart", "ex", "exs", "clj", "lua", "sh", "sql",
]);

const MANIFEST = /(^|\/)(package\.json|tsconfig[^/]*\.json|jsconfig\.json|pyproject\.toml|requirements[^/]*\.txt|pom\.xml|build\.gradle(\.kts)?|[^/]+\.prisma)$/;

const TEST_PATH = [
  /(^|\/)(__tests__|tests?|spec)\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)(test_[^/]+|[^/]+_test|conftest)\.py$/,
  /(^|\/)[^/]+(Test|Tests|IT|TestCase)\.java$/,
];

/** Whether scanning reads inside this file. For the others only the name matters. */
export const isReadPath = (path: string) =>
  MANIFEST.test(path) || Object.hasOwn(LANGUAGES, path.slice(path.lastIndexOf(".") + 1).toLowerCase());

export const isManifestPath = (path: string) => MANIFEST.test(path);

export const isTestPath = (path: string) => TEST_PATH.some((pattern) => pattern.test(path));

function looksMinified(path: string, content: string): boolean {
  if (/\.min\.[cm]?js$/.test(path)) return true;
  if (content.length < 2000) return false;
  return content.length / (content.split("\n").length || 1) > 300;
}

export async function scanRepository(
  root: string,
  subfolder?: string,
  maxSourceFiles: number = LIMITS.maxSourceFiles,
): Promise<ScanResult> {
  const result: ScanResult = {
    sources: [],
    manifests: new Map(),
    skipped: new Map(),
    unsupported: new Map(),
    totalFiles: 0,
  };
  const skip = (reason: string) => result.skipped.set(reason, (result.skipped.get(reason) ?? 0) + 1);

  const base = await realpath(root);
  let start = "";
  if (subfolder) {
    if (!isSafeSubfolder(subfolder)) throw new Error("That subfolder path is not allowed.");
    start = subfolder.replace(/\/+$/, "");
    const real = await realpath(join(base, start)).catch(() => {
      throw new ScanError("That subfolder does not exist in this repository.");
    });
    if (!real.startsWith(base + sep)) throw new Error("That subfolder path is not allowed.");
  }

  const candidates: string[] = [];
  let bytes = 0;

  async function walk(dir: string, manifestsOnly: boolean): Promise<void> {
    const entries = await readdir(join(base, dir), { withFileTypes: true });
    if (entries.some((e) => e.name === "pyvenv.cfg")) {
      skip("virtual environment");
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      // Symlinks are never followed: they could point outside the checkout.
      if (entry.isSymbolicLink()) {
        skip("symlink");
        continue;
      }
      if (entry.isDirectory()) {
        if (manifestsOnly || entry.name.startsWith(".")) continue;
        if (SKIP_DIRS.has(entry.name)) skip(`${entry.name}/ folder`);
        else await walk(path, false);
        continue;
      }
      if (!entry.isFile()) continue;
      if (MANIFEST.test(path)) {
        const info = await lstat(join(base, path));
        if (info.size <= LIMITS.maxFileBytes) {
          result.manifests.set(path, await readFile(join(base, path), "utf8"));
        }
        continue;
      }
      if (manifestsOnly) continue;
      result.totalFiles++;
      const ext = entry.name.includes(".") ? entry.name.split(".").pop()!.toLowerCase() : "";
      if (LANGUAGES[ext]) candidates.push(path);
      else if (UNSUPPORTED.has(ext)) result.unsupported.set(ext, (result.unsupported.get(ext) ?? 0) + 1);
    }
  }

  await walk(start, false);
  // A subfolder analysis still needs the manifests above it (path aliases, dependencies).
  if (start) {
    const parts = start.split("/");
    for (let i = 0; i < parts.length; i++) await walk(parts.slice(0, i).join("/"), true);
  }

  if (candidates.length > maxSourceFiles) {
    throw new RepoTooLarge(
      `This repo has ${candidates.length.toLocaleString("en-US")} source files. The limit is ` +
        `${maxSourceFiles.toLocaleString("en-US")}. Choose a subfolder to analyse.`,
    );
  }

  for (const path of candidates) {
    const info = await lstat(join(base, path));
    if (info.size > LIMITS.maxFileBytes) {
      skip("larger than 1 MB");
      continue;
    }
    bytes += info.size;
    if (bytes > LIMITS.maxRepoBytes) throw new RepoTooLarge("This repo is over the 500 MB limit. Choose a subfolder to analyse.");
    const content = await readFile(join(base, path), "utf8");
    if (looksMinified(path, content)) {
      skip("minified");
      continue;
    }
    if (/@generated|DO NOT EDIT/.test(content.slice(0, 300))) {
      skip("generated");
      continue;
    }
    const ext = path.split(".").pop()!.toLowerCase();
    result.sources.push({ path, content, language: LANGUAGES[ext], isTest: isTestPath(path) });
  }
  return result;
}
