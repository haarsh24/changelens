import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const seed = () =>
  JSON.parse(readFileSync("node_modules/.cache/changelens-e2e.json", "utf8")) as {
    analysisId: string;
    reportId: string;
    repoId: string;
  };

const signIn = (page: Page, who: "alice" | "bob") =>
  page.context().addCookies([{ name: "cl_session", value: `${who}-session`, domain: "localhost", path: "/" }]);

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

/** Collects script errors and blocked resources, which the screen alone would not show. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  return errors;
}

async function openSample(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Sample shop" }).click();
  await expect(page).toHaveURL(/\/a\//);
  await expect(page.getByRole("heading", { name: "Riskiest to change" })).toBeVisible();
}

test("every page credits the maker, and the link opens their site safely", async ({ page }) => {
  for (const path of ["/", "/privacy"]) {
    await page.goto(path);
    const footer = page.getByRole("contentinfo");
    await expect(footer).toHaveText("Made with precision by Harsh");
    const link = footer.getByRole("link", { name: "Harsh", exact: true });
    await expect(link).toHaveAttribute("href", "https://kumarharsh.in/");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    // Just the credit: the privacy page is linked from the header and the homepage, not from here.
    await expect(footer.getByRole("link")).toHaveCount(1);
    // Centred: the text sits in the middle of the page, not against an edge.
    const box = (await footer.locator("p").boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - page.viewportSize()!.width / 2)).toBeLessThan(4);
  }
  // The workspace fills the screen exactly: the footer must not push it into a second scroll.
  await openSample(page);
  await expect(page.getByRole("contentinfo")).toBeInViewport();
  await noSidewaysScroll(page);
});

test("there is no lock page on a server nobody has locked: it goes to the landing page", async ({ page }) => {
  await page.goto("/lock");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Change one line. See everything it touches." })).toBeVisible();
});

test("the homepage explains itself on the first screen", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Change one line. See everything it touches.");
  await expect(page.getByLabel("GitHub repository or pull request link").first()).toBeInViewport();
  const verdict = page.getByText("3 files must change · 2 API routes in reach · 2 pages in reach");
  await expect(verdict).toBeInViewport();

  await page.locator('svg.ripple [role="button"]:visible', { hasText: "listOrders" }).click();
  await expect(page.getByText("1 file must change · 1 API route in reach · 1 page in reach")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Three ways to ask" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("explore dependencies, trace a change, and take the report away", async ({ page }) => {
  const errors = watchErrors(page);
  await openSample(page);
  await expect(page.getByText("9 of 9 files parsed")).toBeVisible();

  await page.getByRole("link", { name: "Dependencies" }).click();
  await page.getByRole("button", { name: /^lib\/, 3 files/ }).click();
  const panel = page.getByRole("complementary", { name: "Selected item" });
  await expect(panel.getByRole("heading", { name: /Used by/ })).toBeVisible();
  await panel.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("button", { name: /^users\.ts, file/ })).toBeVisible();

  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("table")).toContainText("orders.ts");

  await page.getByRole("link", { name: "Impact" }).click();
  await page.getByRole("combobox", { name: "Choose what to change" }).fill("getUser");
  await page.getByRole("option", { name: /^getUser function/ }).click();
  await page.getByRole("radio", { name: "Change signature" }).check();
  await expect(page.getByTestId("verdict")).toContainText("requires changes in 3 files");

  await page.getByRole("button", { name: /listOrders.*src\/lib\/orders\.ts/ }).last().click();
  await expect(page.getByRole("article")).toContainText("await getUser(userId)");

  await page.getByRole("button", { name: "Export Markdown" }).click();
  await expect(page.getByRole("button", { name: "Markdown copied" })).toBeVisible();
  const markdown = await page.evaluate(() => navigator.clipboard.readText());
  expect(markdown).toContain("listOrders");
  expect(markdown).toContain("Must update");

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto(link);
  await expect(page.getByTestId("verdict")).toContainText("requires changes in 3 files");
  expect(errors).toEqual([]);
});

test("search works from the keyboard", async ({ page }) => {
  await openSample(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Search this repository" }).fill("listOrders");
  await expect(page.getByRole("option", { name: /^listOrders/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("verdict")).toContainText("listOrders");
});

test("AI explains a report and suggests targets, and is labelled", async ({ page }) => {
  await openSample(page);
  await page.getByRole("link", { name: "Impact" }).click();
  await page.getByLabel("Describe the change").fill("users will belong to an organisation");
  await page.getByRole("button", { name: "Find what to change" }).click();
  await expect(page.getByText("Suggested by AI. Pick one to run the analysis.")).toBeVisible();
  // Nothing runs until the person picks.
  await expect(page.getByTestId("verdict")).toHaveCount(0);
  await page.getByRole("button", { name: /getUser.*Change signature/ }).click();
  await expect(page.getByTestId("verdict")).toBeVisible();
  await page.getByRole("button", { name: "Explain with AI" }).click();
  await expect(page.getByText("Written by AI from this report")).toBeVisible();
});

test("a private report is closed to everyone without access", async ({ page }) => {
  const { analysisId, reportId } = seed();
  const paths = [
    `/api/reports/${reportId}`,
    `/api/reports/${reportId}/markdown`,
    `/api/analyses/${analysisId}`,
    `/api/analyses/${analysisId}/overview`,
    `/api/analyses/${analysisId}/graph`,
    `/api/analyses/${analysisId}/search?q=user`,
    `/api/analyses/${analysisId}/snippet?path=src/lib/orders.ts&line=5`,
  ];
  for (const who of [null, "bob"] as const) {
    await page.context().clearCookies();
    if (who) await signIn(page, who);
    for (const path of paths) {
      expect((await page.request.get(path)).status(), `${who ?? "a visitor"} on ${path}`).toBe(404);
    }
    await page.goto(`/r/${reportId}`);
    await expect(page.getByText("you do not have access to it")).toBeVisible();
  }

  await page.context().clearCookies();
  await signIn(page, "alice");
  for (const path of paths) expect((await page.request.get(path)).status(), path).toBe(200);
  await page.goto(`/r/${reportId}`);
  await expect(page.getByTestId("verdict")).toContainText("requires changes in 3 files");
});

test("AI stays off for a private repository until its owner turns it on", async ({ page }) => {
  const { reportId } = seed();
  await signIn(page, "alice");
  await page.goto(`/r/${reportId}`);
  await page.getByRole("button", { name: "Explain with AI" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "AI is off for this private repository" })).toBeVisible();

  await page.goto("/repos");
  await expect(page.getByText("acme/secret")).toBeVisible();
  await page.getByRole("checkbox", { name: /Allow AI features/ }).check();
  await expect(page.getByRole("checkbox", { name: /Allow AI features/ })).toBeChecked();

  await page.goto(`/r/${reportId}`);
  await page.getByRole("button", { name: "Explain with AI" }).click();
  await expect(page.getByText("Written by AI from this report")).toBeVisible();
});

test("bad input is refused with a reason", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("GitHub repository or pull request link").first().fill("https://example.com/not/github");
  await page.getByRole("button", { name: "Analyse" }).first().click();
  await expect(page.getByRole("alert").filter({ hasText: /github/i })).toBeVisible();

  const forged = await page.request.post("/api/repos", { data: { url: "sample" }, headers: { Origin: "https://evil.example" } });
  expect(forged.status()).toBe(403);
});

test("a repository that does not exist is reported beside the input, not after a failed analysis", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("GitHub repository or pull request link").first().fill("github.com/acme/typo-in-the-name");
  await page.getByRole("button", { name: "Analyse" }).first().click();
  await expect(page.getByRole("alert").filter({ hasText: "Repository not found" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("nothing scrolls sideways on a phone, and the list comes first", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await noSidewaysScroll(page);
  await openSample(page);
  await noSidewaysScroll(page);
  await page.getByRole("link", { name: "Dependencies" }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await noSidewaysScroll(page);
  await page.goto(`${page.url().split("?")[0]}?tab=impact&node=sym%3Asrc%2Flib%2Fusers.ts%23getUser&type=signature`);
  await expect(page.getByTestId("verdict")).toBeInViewport();
  await noSidewaysScroll(page);
});

test("reduced motion shows the finished ripple at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const unfinished = await page.evaluate(async () => {
    await new Promise((done) => setTimeout(done, 100));
    return document.getAnimations().filter((a) => a.playState === "running").length;
  });
  expect(unfinished).toBe(0);
});

test("screenshots in both themes", async ({ page }, info) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto("/");
    await page.screenshot({ path: info.outputPath(`home-${colorScheme}.png`) });
    await openSample(page);
    const base = page.url().split("?")[0];
    await page.goto(`${base}?tab=impact&node=sym%3Asrc%2Flib%2Fusers.ts%23getUser&type=signature`);
    await expect(page.getByTestId("verdict")).toBeVisible();
    await expect(page.locator(".react-flow__node-heading").first()).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`impact-${colorScheme}.png`) });
  }
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`graphs open positioned and readable (motion: ${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await openSample(page);
    const base = page.url().split("?")[0];
    await page.goto(`${base}?tab=impact&node=sym%3Asrc%2Flib%2Fusers.ts%23getUser&type=signature`);
    const graph = page.locator(".react-flow");
    const heading = page.locator(".react-flow__node-heading").first();
    // Unplaced, the first heading is above the graph. Poll, because the view eases into place.
    await expect
      .poll(async () => {
        const [outer, inner] = [await graph.boundingBox(), await heading.boundingBox()];
        return !!outer && !!inner && inner.x > outer.x + 20 && inner.y > outer.y + 20;
      })
      .toBe(true);
    const scale = await page.locator(".react-flow__viewport").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    expect(scale).toBeGreaterThanOrEqual(0.8);
  });
}
