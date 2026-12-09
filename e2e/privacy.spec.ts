// Runs after app.spec.ts (alphabetical, one worker): the last test erases the database.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const seed = () =>
  JSON.parse(readFileSync("node_modules/.cache/changelens-e2e.json", "utf8")) as { analysisId: string; reportId: string };

const base = () => new URL(`http://localhost:${process.env.E2E_PORT || "3100"}`);

test("the privacy page says where the data is, who can reach it and what it may contact", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your data never leaves this computer" })).toBeVisible();
  await page.getByRole("link", { name: "Privacy", exact: true }).first().click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your data stays on this computer");

  await expect(page.getByTestId("privacy-stored")).toContainText("on this computer");
  await expect(page.getByTestId("privacy-stored")).toContainText("No source code");
  await expect(page.getByTestId("privacy-reach")).toContainText("Only this computer");

  const outbound = page.getByTestId("privacy-outbound");
  for (const host of ["github.com", "api.github.com", "codeload.github.com", "raw.githubusercontent.com"]) {
    await expect(outbound.getByText(host, { exact: true })).toBeVisible();
  }
  // The e2e server has an AI key (for a stand-in), so the AI host is listed and says so.
  await expect(outbound.getByText("api.anthropic.com", { exact: true })).toBeVisible();
  await expect(outbound).toContainText("AI is on");
  // Nothing else is listed.
  await expect(outbound.locator("li")).toHaveCount(5);
});

test("the browser only ever talks to this app", async ({ page }) => {
  const origins = new Set<string>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "http:" || url.protocol === "https:") origins.add(url.origin);
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Sample shop" }).click();
  await expect(page.getByRole("heading", { name: "Riskiest to change" })).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect([...origins]).toEqual([base().origin]);
});

test("a request that names another host is refused, so another site cannot reach the server", async ({ request }) => {
  const evil = { Host: "evil.example" };
  for (const path of ["/", "/privacy", "/api/config", "/api/privacy"]) {
    const response = await request.get(path, { headers: evil });
    expect(response.status(), path).toBe(403);
    // Nothing about the data is in the refusal.
    expect(await response.text()).not.toMatch(/repos|analyses|github/i);
  }
  // The same paths answer under every name for this computer.
  for (const host of [`localhost:${base().port}`, `127.0.0.1:${base().port}`]) {
    expect((await request.get("/api/privacy", { headers: { Host: host } })).status(), host).toBe(200);
  }
});

test("another site cannot erase the data", async ({ request }) => {
  const body = { confirm: "erase" };
  const crossSite = await request.post("/api/privacy/erase", { data: body, headers: { Origin: "https://evil.example" } });
  expect(crossSite.status()).toBe(403);
  const noConfirmation = await request.post("/api/privacy/erase", { data: {} });
  expect(noConfirmation.status()).toBe(400);
  const { analysisId } = seed();
  // Still there (the private one is closed to a visitor, which is a 404 either way, so look at the privacy facts).
  const facts = await (await request.get("/api/privacy")).json();
  expect(facts.storage.counts.analyses).toBeGreaterThan(0);
  expect(analysisId).toBeTruthy();
});

async function eraseFromPage(page: Page) {
  await page.goto("/privacy");
  await page.getByRole("button", { name: "Erase everything" }).click();
  await expect(page.getByRole("button", { name: "Yes, erase it all" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  // Cancelling erased nothing.
  expect((await (await page.request.get("/api/privacy")).json()).storage.counts.repos).toBeGreaterThan(1);
  await page.getByRole("button", { name: "Erase everything" }).click();
  await page.getByRole("button", { name: "Yes, erase it all" }).click();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
}

test("erase removes everything that was added and keeps the bundled sample", async ({ page }) => {
  const { analysisId, reportId } = seed();
  await page.context().addCookies([{ name: "cl_session", value: "alice-session", domain: "localhost", path: "/" }]);
  expect((await page.request.get(`/api/analyses/${analysisId}`)).status()).toBe(200);
  const before = (await (await page.request.get("/api/privacy")).json()).storage.counts;

  await eraseFromPage(page);

  expect((await page.request.get(`/api/analyses/${analysisId}`)).status()).toBe(404);
  expect((await page.request.get(`/api/reports/${reportId}`)).status()).toBe(404);
  const facts = await (await page.request.get("/api/privacy")).json();
  // Only the bundled sample is left, with its own analysis and reports.
  expect(facts.storage.counts.repos).toBe(1);
  expect(facts.storage.counts.analyses).toBeLessThan(before.analyses);
  expect(facts.storage.counts.reports).toBeLessThan(before.reports);
  expect(facts.outbound.observed).toEqual([]);

  // The sample still opens.
  await page.goto("/");
  await page.getByRole("button", { name: "Sample shop" }).click();
  await expect(page.getByRole("heading", { name: "Riskiest to change" })).toBeVisible();
});
