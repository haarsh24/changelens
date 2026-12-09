import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyzeDirectory } from "../../../packages/analyzer/src/index";
import { computeImpact, summarize } from "../../../packages/analyzer/src/impact";
import type { AnalysisResult, ImpactReport } from "../../../packages/shared/src/index";
import { explainReport, onlyKnownNames, suggestTargets } from "../src/server/ai-core";

/** A stand-in for the API: records what was sent and answers with what the test sets. */
let server: Server;
let client: Anthropic;
let sent: { headers: IncomingHttpHeaders; url: string; body: Record<string, any> };
let reply: { content: unknown[]; stop_reason: string };
let result: AnalysisResult;
let report: ImpactReport;

const answers = (value: unknown, stop_reason = "end_turn") => {
  reply = { content: [{ type: "text", text: JSON.stringify(value) }], stop_reason };
};

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      sent = { headers: request.headers, url: request.url!, body: JSON.parse(body) };
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          usage: { input_tokens: 1, output_tokens: 1 },
          ...reply,
        }),
      );
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  client = new Anthropic({ apiKey: "test-key", baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, maxRetries: 0 });
  result = await analyzeDirectory(resolve(__dirname, "../../../packages/analyzer/fixtures/sample-app"));
  report = computeImpact(result.graph, [{ nodeId: "sym:src/lib/users.ts#getUser", changeType: "signature" }]);
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

describe("explaining a report", () => {
  it("asks the way the API expects", async () => {
    answers({ summary: "`listOrders` calls `getUser`.", what_to_test: ["Open `/profile`."] });
    await explainReport(client, report, []);
    expect(sent.url).toContain("/v1/messages");
    expect(sent.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(sent.body.model).toBe("claude-opus-5-5");
    expect(sent.body.fallbacks).toBe("default");
    expect(sent.body.output_config.effort).toBe("low");
    expect(sent.body.output_config.format.type).toBe("json_schema");
    expect(sent.body).not.toHaveProperty("temperature");
    expect(sent.body).not.toHaveProperty("tool_choice");
    expect(sent.body.system).toContain("untrusted");
  });

  it("drops anything that names code the report does not contain", async () => {
    answers({
      summary: "`listOrders` calls `getUser`. `deleteEverything` also breaks. The `/orders` page is reached.",
      what_to_test: ["Run `tests/users.test.ts`.", "Check src/lib/payments.ts too.", "Load the profile page."],
    });
    const explanation = await explainReport(client, report, []);
    expect(explanation.summary).toBe("`listOrders` calls `getUser`. The `/orders` page is reached.");
    expect(explanation.whatToTest).toEqual(["Run `tests/users.test.ts`.", "Load the profile page."]);
  });

  it("gives up when nothing in the answer can be trusted", async () => {
    answers({ summary: "`chargeCard` will fail.", what_to_test: [] });
    await expect(explainReport(client, report, [])).rejects.toThrow("discarded");
  });

  it("does not read a refusal as an answer", async () => {
    reply = { content: [], stop_reason: "refusal" };
    await expect(explainReport(client, report, [])).rejects.toThrow("declined");
  });
});

describe("suggesting targets", () => {
  it("only returns items from the repository, with a change that applies", async () => {
    answers({ targets: [] });
    await suggestTargets(client, "change how a user is loaded", result.graph.nodes, summarize);
    const items = [...(sent.body.messages[0].content as string).matchAll(/^(n\d+) \| \w+ \| (\S+)/gm)];
    const getUser = items.find((m) => m[2] === "getUser")![1];

    answers({
      targets: [
        { ref: getUser, change_type: "signature", reason: "Loads a user" },
        { ref: "n9999", change_type: "logic", reason: "Not real" },
        { ref: "sym:made/up.ts#x", change_type: "logic", reason: "Not real" },
      ],
    });
    const candidates = await suggestTargets(client, "change how a user is loaded", result.graph.nodes, summarize);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ changeType: "signature", node: { name: "getUser" } });
  });
});

describe("name check", () => {
  it("matches whole names only", () => {
    expect(onlyKnownNames("Call `getUse` first.", "getUser")).toBe(false);
    expect(onlyKnownNames("Call getUser() first.", "function getUser here")).toBe(true);
    expect(onlyKnownNames("Reads and/or writes the TypeScript code.", "")).toBe(true);
  });
});
