import { appConfigured } from "@changelens/worker/github";
import type { Config } from "@/lib/api-types";
import { installUrl } from "@/server/add-repository";
import { aiConfigured } from "@/server/ai";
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
  };
});
