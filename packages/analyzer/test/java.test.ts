import { describe, expect, it } from "vitest";
import { computeImpact } from "../src/impact";
import { analyzed, edges, node, tier } from "./helpers";

const S = "sym:src/main/java/com/acme/shop/";
const OWNER = `${S}model/Owner.java#Owner`;
const SERVICE = `${S}service/OwnerService.java#OwnerService`;
const IMPL = `${S}service/OwnerServiceImpl.java#OwnerServiceImpl`;
const CONTROLLER = `${S}web/OwnerController.java#OwnerController`;
const SLUG = `${S}util/Strings.java#Strings.slug`;

describe("Java graph", () => {
  it("reads the whole repository without parse errors, and says it is Java", async () => {
    const r = await analyzed("java-app");
    expect(r.coverage.parseErrors).toEqual([]);
    expect(r.stats.languages).toEqual(["Java"]);
    expect(r.coverage.importsResolved).toBe(r.coverage.importsTotal);
  });

  it("links imports to the type that is imported, not to the package", async () => {
    const r = await analyzed("java-app");
    expect(edges(r, "file:src/main/java/com/acme/shop/web/OwnerController.java", SERVICE, "imports")).toHaveLength(1);
    expect(edges(r, "file:src/main/java/com/acme/shop/web/OwnerController.java", `${S}util/Paths.java#Paths`, "imports")).toHaveLength(1);
  });

  it("calls through an interface, a constructor, a static import and a lambda", async () => {
    const r = await analyzed("java-app");
    expect(edges(r, `${CONTROLLER}.show`, `${SERVICE}.find`, "calls")[0]).toMatchObject({ confidence: "certain", line: 23 });
    expect(edges(r, `${IMPL}.rename`, SLUG, "calls")[0].confidence).toBe("certain");
    expect(edges(r, `${IMPL}.rename`, `${IMPL}.find`, "calls")[0].confidence).toBe("certain");
    // The test builds the object, then calls what it built.
    expect(edges(r, "file:src/test/java/com/acme/shop/service/OwnerServiceTest.java", `${IMPL}.new`, "tests")).toHaveLength(1);
  });

  it("calls a method that is inherited, and says it is less sure about it", async () => {
    const r = await analyzed("java-app");
    expect(edges(r, `${CONTROLLER}.rename`, `${S}model/BaseEntity.java#BaseEntity.getId`, "calls")[0].confidence).toBe("likely");
  });

  it("treats an implementation as a change to the interface method it implements", async () => {
    const r = await analyzed("java-app");
    expect(edges(r, `${IMPL}.find`, `${SERVICE}.find`, "extends")).toHaveLength(1);
    expect(edges(r, IMPL, SERVICE, "extends")).toHaveLength(1);
    expect(edges(r, OWNER, `${S}model/BaseEntity.java#BaseEntity`, "extends")).toHaveLength(1);
  });

  it("finds JPA entities, and whether code reads or writes them through a repository", async () => {
    const r = await analyzed("java-app");
    expect(node(r, OWNER)?.kind).toBe("model");
    expect(node(r, `${S}model/BaseEntity.java#BaseEntity`)?.kind).toBe("model");
    expect(edges(r, `${IMPL}.find`, OWNER, "reads")).toHaveLength(1);
    expect(edges(r, `${IMPL}.byName`, OWNER, "reads")).toHaveLength(1);
    expect(edges(r, `${IMPL}.rename`, OWNER, "writes")).toHaveLength(1);
  });

  it("finds Spring routes: class prefix, verbs, constants and RequestMapping", async () => {
    const r = await analyzed("java-app");
    const handled = (route: string, method: string) => edges(r, `route:${route}`, `${CONTROLLER}.${method}`, "handled_by");
    expect(handled("GET /api/owners/:id", "show")).toHaveLength(1);
    expect(handled("POST /api/owners", "rename")).toHaveLength(1);
    expect(handled("GET /api/owners/search", "search")).toHaveLength(1);
    // The path is a constant on another type.
    expect(handled("GET /api/owners/health", "health")).toHaveLength(1);
  });

  it("finds JAX-RS routes, where the verb and the path are separate annotations", async () => {
    const r = await analyzed("java-app");
    expect(edges(r, "route:GET /ping/:n", `${S}rest/PingResource.java#PingResource.ping`, "handled_by")).toHaveLength(1);
  });

  it("keeps constants, enums and records as their own nodes", async () => {
    const r = await analyzed("java-app");
    expect(node(r, `${S}util/Strings.java#Strings.MAX`)?.kind).toBe("constant");
    expect(edges(r, `${IMPL}.rename`, `${S}util/Strings.java#Strings.MAX`, "references")).toHaveLength(1);
    expect(node(r, `${S}web/Mode.java#Mode`)?.kind).toBe("type");
    expect(edges(r, `${S}model/Pair.java#Pair`, OWNER, "references")).toHaveLength(1);
  });

  it("records environment variables, and names a library once, without the JDK", async () => {
    const r = await analyzed("java-app");
    expect(edges(r, IMPL, "env:SHOP_REGION", "uses_env")).toHaveLength(1);
    expect(node(r, "pkg:maven:org.springframework.boot")?.version).toBe("3.2.0");
    // The rest of Spring is one library, not one per package.
    expect(node(r, "pkg:maven:org.springframework")).toBeDefined();
    expect(node(r, "pkg:maven:org.springframework.web")).toBeUndefined();
    expect(r.graph.nodes.some((n) => n.id.startsWith("pkg:maven:java"))).toBe(false);
  });

  it("keeps methods whose parameters carry a type annotation on an array or varargs type", async () => {
    const r = await analyzed("java-app");
    for (const name of ["join", "bytes", "after"]) expect(node(r, `${S}util/Nulls.java#Nulls.${name}`)?.kind).toBe("method");
    expect(node(r, `${S}util/Nulls.java#Nulls.join`)?.line).toBe(6);
    expect(r.coverage.parseErrors).toEqual([]);
  });

  it("counts every overload as one method, and a changed overload as a changed signature", async () => {
    const r = await analyzed("java-app");
    expect(node(r, `${IMPL}.label`)?.params).toEqual(["owner: Owner"]);
    expect(node(r, `${IMPL}.label`)?.sigHash).toBeTruthy();
  });

  it("does not report a method call on an unknown receiver as certain", async () => {
    const r = await analyzed("java-app");
    const calls = r.graph.edges.filter((e) => e.kind === "calls" && e.confidence === "certain");
    for (const e of calls) expect(r.graph.nodes.some((n) => n.id === e.to)).toBe(true);
  });

  it("lets a call through an interface reach every implementation that overrides it", async () => {
    const r = await analyzed("java-app");
    expect(edges(r, `${CONTROLLER}.show`, `${SERVICE}.find`, "calls")[0].confidence).toBe("certain");
    expect(edges(r, `${CONTROLLER}.show`, `${IMPL}.find`, "calls")[0].confidence).toBe("likely");
  });

  it("reaches the route when the implementation behind an interface changes", async () => {
    const r = await analyzed("java-app");
    const report = computeImpact(r.graph, [{ nodeId: `${IMPL}.find`, changeType: "logic" }], { coverage: r.coverage });
    // Nothing has to be rewritten for a change inside a method, but the callers are worth a look.
    expect(tier(report, "must_update")).toEqual([]);
    expect(tier(report, "likely")).toEqual(
      expect.arrayContaining([`${IMPL}.rename`, `${CONTROLLER}.show`, "route:GET /api/owners/:id"]),
    );
  });

  it("reports a signature change of an interface method as a required update", async () => {
    const r = await analyzed("java-app");
    const report = computeImpact(r.graph, [{ nodeId: `${SERVICE}.find`, changeType: "signature" }], { coverage: r.coverage });
    expect(tier(report, "must_update")).toEqual(expect.arrayContaining([`${CONTROLLER}.show`, "route:GET /api/owners/:id"]));
  });

  it("reaches routes and tests when an entity is renamed", async () => {
    const r = await analyzed("java-app");
    const report = computeImpact(r.graph, [{ nodeId: OWNER, changeType: "rename" }], { coverage: r.coverage });
    const ids = report.affected.map((a) => a.nodeId);
    expect(ids).toContain(`${CONTROLLER}.rename`);
    expect(ids).toContain("route:POST /api/owners");
    expect(ids).toContain("file:src/test/java/com/acme/shop/service/OwnerServiceTest.java");
  });
});
