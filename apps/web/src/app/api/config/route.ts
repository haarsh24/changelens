import { appConfigured } from "@changelens/worker/github";
import type { Config } from "@/lib/api-types";
import { installUrl } from "@/server/add-repository";
import { aiConfigured } from "@/server/ai";
import { accessMode } from "@/server/boundary";
import { route } from "@/server/http";
import { getViewer } from "@/server/session";

export const dynamic = "force-dynamic";

export const GET = route(async (): Promise<Config> => {
  const viewer = await getViewer();
  return {
    ai: aiConfigured(),
    github: appConfigured(),
    user: viewer?.user.login ?? null,
    installUrl: appConfigured() ? installUrl() : null,
    // The proxy answers nothing when this is "unconfigured", so it cannot be asked.
    access: accessMode() === "unconfigured" ? "open" : (accessMode() as Config["access"]),
  };
});
