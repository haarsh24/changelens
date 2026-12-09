import { requireReadyAnalysis } from "@/server/access";
import { route } from "@/server/http";
import { searchNodes } from "@/server/search";

export const GET = route<{ id: string }>(async (request, { id }) => {
  const { data } = await requireReadyAnalysis(id);
  const query = new URL(request.url).searchParams.get("q")?.slice(0, 200) ?? "";
  return { results: searchNodes(data.graph, query) };
});
