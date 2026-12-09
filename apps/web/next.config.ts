import { resolve } from "node:path";
import type { NextConfig } from "next";

// Next is always started from apps/web.
const root = resolve(process.cwd(), "../..");
const dev = process.env.NODE_ENV !== "production";

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const sample = ["../../packages/analyzer/fixtures/sample-app/**/*"];
// The TypeScript library declarations and the parser grammars, for analysing inside a function.
const analyzer = [
  "../../node_modules/typescript/lib/lib*.d.ts",
  "../../node_modules/web-tree-sitter/*.wasm",
  "../../node_modules/tree-sitter-python/tree-sitter-python.wasm",
  "../../node_modules/tree-sitter-java/tree-sitter-java.wasm",
];

const config: NextConfig = {
  transpilePackages: ["@changelens/shared", "@changelens/analyzer", "@changelens/db", "@changelens/worker"],
  // Left as ordinary packages: they load their own data files from beside themselves.
  serverExternalPackages: ["pg", "pg-boss", "typescript", "web-tree-sitter"],
  poweredByHeader: false,
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: { root },
  outputFileTracingRoot: root,
  // Files read from disk at run time, which the build cannot discover from imports.
  outputFileTracingIncludes: {
    "/api/analyses/\\[id\\]/snippet": sample,
    "/api/reports/\\[id\\]/explain": sample,
    "/api/repos": analyzer,
    "/api/analyses/\\[id\\]/impact/pr": analyzer,
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Report links are unguessable, so they must not leak to other sites.
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};

export default config;
