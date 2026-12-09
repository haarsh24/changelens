import type { Privacy } from "@/lib/api-types";
import { route } from "@/server/http";
import { getPrivacy } from "@/server/privacy";

export const dynamic = "force-dynamic";

export const GET = route(async (): Promise<Privacy> => getPrivacy());
