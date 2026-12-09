/** Runs in its own process, with no secrets in its environment. It only parses. */
import { analyzeDirectory, ScanError } from "@changelens/analyzer";

process.on("message", async (message: { root: string; subfolder?: string }) => {
  try {
    const result = await analyzeDirectory(message.root, {
      subfolder: message.subfolder,
      onProgress: (progress) => process.send!({ type: "progress", progress }),
    });
    process.send!({ type: "result", result }, () => process.exit(0));
  } catch (error) {
    const known = error instanceof ScanError;
    process.send!(
      { type: "error", known, message: (error as Error).message, stack: (error as Error).stack },
      () => process.exit(1),
    );
  }
});
