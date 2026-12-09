import { z } from "zod";
import { eraseAllData } from "@changelens/db";
import { accessMode } from "@/server/boundary";
import { HttpError, readBody, route } from "@/server/http";

export const dynamic = "force-dynamic";

/** Deletes everything that was added. The body must say so, so that no stray request can do it. */
export const POST = route(async (request) => {
  if (accessMode() === "open") throw new HttpError(403, "Erase is switched off on an open server.");
  await readBody(request, z.object({ confirm: z.literal("erase") }));
  return eraseAllData();
});
