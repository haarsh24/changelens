import { dirname } from "node:path";
import ts from "typescript";
import type { SourceFile } from "../scan";
import type { Resolution } from "./resolve";

const ROOT = "/repo/";

export const toRelative = (fileName: string) => (fileName.startsWith(ROOT) ? fileName.slice(ROOT.length) : null);

const OPTIONS: ts.CompilerOptions = {
  allowJs: true,
  checkJs: false,
  noEmit: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.Preserve,
  types: [],
  skipLibCheck: true,
  allowImportingTsExtensions: true,
  allowNonTsExtensions: true,
};

const libCache = new Map<string, ts.SourceFile>();

function extensionOf(path: string): ts.Extension {
  const found = [".d.ts", ".tsx", ".ts", ".jsx", ".mts", ".cts", ".mjs", ".cjs", ".js"].find((e) => path.endsWith(e));
  return (found ?? ".ts") as ts.Extension;
}

/**
 * A compiler that can only see the repository's own source files and TypeScript's
 * built-in type libraries. Nothing else on disk is readable, and nothing runs.
 */
export function createProgram(files: SourceFile[], resolve: (specifier: string, from: string) => Resolution) {
  const contents = new Map(files.map((f) => [ROOT + f.path, f.content]));
  const libDir = dirname(ts.getDefaultLibFilePath(OPTIONS));
  const isLib = (name: string) => name.startsWith(libDir);

  const host: ts.CompilerHost = {
    getSourceFile(fileName, languageVersion) {
      if (isLib(fileName)) {
        let cached = libCache.get(fileName);
        const text = cached ? undefined : ts.sys.readFile(fileName);
        if (!cached && text !== undefined) {
          cached = ts.createSourceFile(fileName, text, languageVersion, true);
          libCache.set(fileName, cached);
        }
        return cached;
      }
      const text = contents.get(fileName);
      return text === undefined ? undefined : ts.createSourceFile(fileName, text, languageVersion, true);
    },
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    writeFile: () => {},
    getCurrentDirectory: () => ROOT,
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (f) => contents.has(f) || (isLib(f) && ts.sys.fileExists(f)),
    readFile: (f) => contents.get(f) ?? (isLib(f) ? ts.sys.readFile(f) : undefined),
    resolveModuleNameLiterals(literals, containingFile) {
      const from = toRelative(containingFile);
      return literals.map((literal) => {
        const found = from === null ? null : resolve(literal.text, from);
        if (found?.kind !== "file") return { resolvedModule: undefined };
        return {
          resolvedModule: {
            resolvedFileName: ROOT + found.path,
            extension: extensionOf(found.path),
            isExternalLibraryImport: false,
          },
        };
      });
    },
  };

  const program = ts.createProgram({ rootNames: [...contents.keys()], options: OPTIONS, host });
  return {
    program,
    checker: program.getTypeChecker(),
    sourceFile: (path: string) => program.getSourceFile(ROOT + path),
  };
}
