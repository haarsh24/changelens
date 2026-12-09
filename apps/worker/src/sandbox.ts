import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { LIMITS, type AnalysisResult, type Progress } from "@changelens/shared";
import { UserError } from "./errors";

const CHILD = fileURLToPath(new URL("./child.ts", import.meta.url));
/** Never the checkout: Node must not resolve anything from an analysed repository. */
const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

export function analyzeInSandbox(
  root: string,
  options: { subfolder?: string; onProgress?: (progress: Progress) => void; timeoutMs?: number } = {},
): Promise<AnalysisResult> {
  const memory = Number(process.env.ANALYSIS_MEMORY_MB) || 2048;
  return new Promise((resolve, reject) => {
    const child = fork(CHILD, [], {
      cwd: PROJECT_ROOT,
      execArgv: ["--import", "tsx", `--max-old-space-size=${memory}`],
      env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV },
      serialization: "advanced",
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let settled = false;
    let stderr = "";
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      action();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new UserError("The analysis took longer than 10 minutes. Choose a subfolder to analyse.")));
      child.kill("SIGKILL");
    }, options.timeoutMs ?? LIMITS.jobTimeoutMs);

    child.stderr?.on("data", (chunk) => (stderr = (stderr + chunk).slice(-4000)));
    child.on("message", (message: any) => {
      if (message.type === "progress") options.onProgress?.(message.progress);
      else if (message.type === "result") finish(() => resolve(message.result));
      else {
        if (!message.known) console.error("Analysis failed:", message.stack ?? message.message);
        finish(() =>
          reject(message.known ? new UserError(message.message) : new Error("The analyzer stopped on this code.")),
        );
      }
    });
    child.on("error", (error) => finish(() => reject(error)));
    child.on("exit", (code, signal) => {
      finish(() => {
        if (/heap out of memory/i.test(stderr)) {
          reject(new UserError("The analysis ran out of memory. Choose a subfolder to analyse."));
        } else {
          console.error(`Analysis process ended (${signal ?? code}):`, stderr);
          reject(new Error("The analysis process ended early."));
        }
      });
    });
    child.send({ root, subfolder: options.subfolder });
  });
}
