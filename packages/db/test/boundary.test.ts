import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeDb,
  createAnalysis,
  eraseAllData,
  findRepo,
  listEgress,
  storageFacts,
  trackEgress,
  upsertRepo,
  upsertUser,
} from "../src";
import { migrateDb } from "../src/migrate";
import { startPostgres } from "../../../scripts/postgres";

let postgres: Awaited<ReturnType<typeof startPostgres>>;

beforeAll(async () => {
  postgres = await startPostgres(await mkdtemp(join(tmpdir(), "cl-pg-")));
  process.env.DATABASE_URL = postgres.url;
  await migrateDb();
});

afterAll(async () => {
  await closeDb();
  await postgres?.stop();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

describe("egress counter", () => {
  it("counts allowed and blocked contacts per host, and stores nothing but the host", async () => {
    trackEgress({ host: "api.github.com", blocked: false });
    trackEgress({ host: "api.github.com", blocked: false });
    trackEgress({ host: "evil.example", blocked: true });
    await settle();
    const rows = await listEgress();
    const github = rows.find((r) => r.host === "api.github.com");
    const evil = rows.find((r) => r.host === "evil.example");
    expect(github).toMatchObject({ requests: 2, blocked: 0 });
    expect(evil).toMatchObject({ requests: 0, blocked: 1 });
    expect(Object.keys(github!).sort()).toEqual(["blocked", "host", "lastAt", "requests"]);
  });
});

describe("storage facts and erase", () => {
  it("reports how much is stored", async () => {
    await upsertRepo({ owner: "acme", name: "shop" });
    const facts = await storageFacts();
    expect(facts.counts.repos).toBe(1);
    expect(facts.bytes).toBeGreaterThan(0);
  });

  it("erases repositories, analyses, people and the egress log, but keeps the bundled sample", async () => {
    const sample = await upsertRepo({ owner: "changelens", name: "sample-shop", source: "sample" });
    const repo = await upsertRepo({ owner: "acme", name: "private-thing", isPrivate: true });
    await createAnalysis({ repoId: repo.id });
    await upsertUser(4242, "someone");
    trackEgress({ host: "github.com", blocked: false });
    await settle();

    const result = await eraseAllData();
    expect(result.repos).toBeGreaterThanOrEqual(1);

    expect(await findRepo("acme", "private-thing")).toBeUndefined();
    expect(await findRepo("acme", "shop")).toBeUndefined();
    expect((await findRepo("changelens", "sample-shop"))?.id).toBe(sample.id);
    expect(await listEgress()).toEqual([]);
    const facts = await storageFacts();
    expect(facts.counts.repos).toBe(1);
    expect(facts.counts.analyses).toBe(0);
  });
});
