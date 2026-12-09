import { describe, expect, it } from "vitest";
import { computeImpact } from "../src/impact";
import { analyzed, edges, node, tier } from "./helpers";

const GET_USER = "sym:app/services/users.py#get_user";

describe("Python graph", () => {
  it("follows relative imports and package re-exports to the real function", async () => {
    const r = await analyzed("py-app");
    const [call] = edges(r, "sym:app/api.py#read_user", GET_USER, "calls");
    expect(call).toMatchObject({ confidence: "certain", file: "app/api.py", line: 10 });
  });

  it("does not confuse a parameter with a module-level function of the same name", async () => {
    const r = await analyzed("py-app");
    expect(edges(r, "sym:app/services/users.py#shadowed", GET_USER)).toEqual([]);
  });

  it("resolves self calls as certain, and constructed objects as likely", async () => {
    const r = await analyzed("py-app");
    const base = "sym:app/services/users.py#";
    expect(edges(r, `${base}Mailer.send`, `${base}Mailer.render`, "calls")[0].confidence).toBe("certain");
    expect(edges(r, `${base}notify`, `${base}Mailer.send`, "calls")[0].confidence).toBe("likely");
  });

  it("finds SQLAlchemy models and whether code reads or writes them", async () => {
    const r = await analyzed("py-app");
    const model = "sym:app/models.py#User";
    expect(node(r, model)?.kind).toBe("model");
    expect(edges(r, GET_USER, model, "reads")).toHaveLength(1);
    expect(edges(r, "sym:app/services/users.py#create_user", model, "writes")).toHaveLength(1);
  });

  it("finds FastAPI and Flask routes with their prefixes", async () => {
    const r = await analyzed("py-app");
    expect(edges(r, "route:GET /api/users/:user_id", "sym:app/api.py#read_user", "handled_by")).toHaveLength(1);
    expect(edges(r, "route:GET /health", "sym:app/health.py#health", "handled_by")).toHaveLength(1);
  });

  it("records environment variables, packages and tests", async () => {
    const r = await analyzed("py-app");
    expect(edges(r, "sym:app/health.py#health", "env:APP_ENV", "uses_env")).toHaveLength(1);
    expect(node(r, "pkg:pypi:fastapi")?.version).toBe("==0.115.0");
    expect(node(r, "pkg:pypi:os")).toBeUndefined();
    expect(edges(r, "file:tests/test_users.py", GET_USER, "tests")).toHaveLength(1);
  });

  it("reports the impact of a signature change", async () => {
    const r = await analyzed("py-app");
    const report = computeImpact(r.graph, [{ nodeId: GET_USER, changeType: "signature" }], { coverage: r.coverage });
    expect(tier(report, "must_update")).toEqual([
      "file:tests/test_users.py",
      "route:GET /api/users/:user_id",
      "sym:app/api.py#read_user",
    ]);
  });
});
