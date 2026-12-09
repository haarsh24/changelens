import { describe, expect, it } from "vitest";
import { analyzed, edges, node } from "./helpers";

describe("TypeScript graph: traps", () => {
  it("resolves a path alias through a barrel file to the real symbol", async () => {
    const r = await analyzed("traps");
    const [call] = edges(r, "sym:src/cart.ts#cartLine", "sym:src/utils/format.ts#formatPrice", "calls");
    expect(call).toMatchObject({ confidence: "certain", file: "src/cart.ts", line: 4 });
  });

  it("does not link a consumer to the other things a barrel exports", async () => {
    const r = await analyzed("traps");
    const fromBlog = r.graph.edges.filter((e) => e.file === "src/blog.ts");
    expect(fromBlog.some((e) => e.to.includes("format"))).toBe(false);
    expect(edges(r, "sym:src/blog.ts#postUrl", "sym:src/utils/slug.ts#slugify", "calls")).toHaveLength(1);
  });

  it("keeps same-named functions apart", async () => {
    const r = await analyzed("traps");
    expect(edges(r, "sym:src/useA.ts#useA", "sym:src/a/get.ts#get")).toHaveLength(1);
    expect(r.graph.edges.some((e) => e.to === "sym:src/b/get.ts#get")).toBe(false);
  });

  it("marks type-only links", async () => {
    const r = await analyzed("traps");
    const links = edges(r, "sym:src/typed.ts#accountId", "sym:src/types.ts#Account");
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((e) => e.typeOnly)).toBe(true);
  });

  it("follows literal dynamic imports, and marks computed ones as possible", async () => {
    const r = await analyzed("traps");
    expect(edges(r, "sym:src/loader.ts#load", "sym:src/lazy.ts#run", "calls")).toHaveLength(1);
    const [locale] = edges(r, "sym:src/loader.ts#loadLocale", "file:src/locales/en.ts", "imports");
    expect(locale.confidence).toBe("possible");
  });

  it("records side-effect imports and inheritance", async () => {
    const r = await analyzed("traps");
    expect(edges(r, "file:src/boot.ts", "file:src/polyfill.ts", "imports")).toHaveLength(1);
    expect(edges(r, "sym:src/shape.ts#Square", "sym:src/shape.ts#Shape", "extends")).toHaveLength(1);
    expect(edges(r, "sym:src/shape.ts#Shape.describe", "sym:src/shape.ts#Shape.area", "calls")).toHaveLength(1);
  });

  it("links external packages and never reads node_modules", async () => {
    const r = await analyzed("traps");
    expect(edges(r, "file:src/utils/slug.ts", "pkg:npm:lodash", "uses_package")).toHaveLength(1);
    expect(node(r, "pkg:npm:lodash")?.version).toBe("^4.17.21");
    expect(r.graph.nodes.some((n) => n.path?.includes("node_modules"))).toBe(false);
  });

  it("reports a file with a syntax error and still analyses the rest", async () => {
    const r = await analyzed("traps");
    expect(r.coverage.parseErrors).toEqual(["src/broken.ts"]);
    expect(node(r, "sym:src/cart.ts#cartLine")).toBeDefined();
  });
});

describe("TypeScript graph: frameworks", () => {
  it("finds Next.js routes and pages with their handlers", async () => {
    const r = await analyzed("sample-app");
    expect(edges(r, "route:GET /api/profile", "sym:src/app/api/profile/route.ts#GET", "handled_by")).toHaveLength(1);
    expect(edges(r, "page:/profile", "sym:src/app/profile/page.tsx#ProfilePage", "handled_by")).toHaveLength(1);
  });

  it("links client calls to routes", async () => {
    const r = await analyzed("sample-app");
    const [req] = edges(r, "sym:src/app/profile/page.tsx#ProfilePage", "route:GET /api/profile", "requests");
    expect(req.confidence).toBe("likely");
  });

  it("reads Prisma models and how code uses them", async () => {
    const r = await analyzed("sample-app");
    expect(node(r, "model:User")?.kind).toBe("model");
    expect(edges(r, "sym:src/lib/users.ts#getUser", "model:User", "reads")).toHaveLength(1);
    expect(edges(r, "sym:src/lib/orders.ts#listOrders", "model:Order", "reads")).toHaveLength(1);
  });

  it("links tests to what they exercise", async () => {
    const r = await analyzed("sample-app");
    expect(node(r, "file:tests/users.test.ts")?.kind).toBe("test");
    expect(edges(r, "file:tests/users.test.ts", "sym:src/lib/users.ts#getUser", "tests")).toHaveLength(1);
  });

  it("handles CommonJS Express apps, mounted routers and inline handlers", async () => {
    const r = await analyzed("express-app");
    expect(edges(r, "route:GET /api/users/:id", "sym:routes/users.js#showUser", "handled_by")).toHaveLength(1);
    expect(node(r, "route:POST /api/users")).toBeDefined();
    expect(edges(r, "sym:routes/users.js#showUser", "sym:services/users.js#findUser", "calls")).toHaveLength(1);
    expect(r.graph.edges.some((e) => e.to === "sym:services/users.js#saveUser" && e.from.includes("POST"))).toBe(true);
    expect(node(r, "env:PORT")).toBeDefined();
  });

  it("rates a template-string request as possible and a literal one as likely", async () => {
    const r = await analyzed("express-app");
    const [templated] = edges(r, "sym:client/api.js#loadUser", "route:GET /api/users/:id", "requests");
    const [literal] = edges(r, "sym:client/api.js#createUser", "route:POST /api/users", "requests");
    expect(templated.confidence).toBe("possible");
    expect(literal.confidence).toBe("likely");
  });
});
