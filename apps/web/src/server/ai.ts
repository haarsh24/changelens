import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getUserRepo, type Repo } from "@changelens/db";
import { AiError } from "./ai-core";
import { HttpError } from "./http";
import { enforceAiLimit } from "./limit";
import { getViewer } from "./session";

export const aiConfigured = () => !!process.env.ANTHROPIC_API_KEY;

/**
 * Runs one AI call after checking that it is allowed. A private repository sends nothing to the
 * model until the person looking has switched AI on for it.
 */
export async function withAi<T>(request: Request, repo: Repo, work: (client: Anthropic) => Promise<T>): Promise<T> {
  if (!aiConfigured()) throw new HttpError(404, "AI features are off on this server.");
  const viewer = await getViewer();
  if (repo.isPrivate && !(viewer && (await getUserRepo(viewer.user.id, repo.id))?.aiEnabled)) {
    throw new HttpError(
      403,
      "AI is off for this private repository. You can turn it on under My repos; code snippets are then sent to the AI provider.",
    );
  }
  enforceAiLimit(request, viewer);
  try {
    return await work(new Anthropic({ timeout: 60_000, maxRetries: 1 }));
  } catch (error) {
    if (error instanceof AiError) throw new HttpError(error.status, error.message);
    throw error;
  }
}
