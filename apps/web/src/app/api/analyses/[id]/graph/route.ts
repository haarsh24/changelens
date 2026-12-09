import { findCycles } from "@changelens/analyzer/overview";
import { buildView } from "@changelens/analyzer/view";
import { requireReadyAnalysis } from "@/server/access";
import { route } from "@/server/http";

export const GET = route<{ id: string }>(async (request, { id }) => {
  const { data } = await requireReadyAnalysis(id);
  const query = new URL(request.url).searchParams;
  return buildView(data.graph, findCycles(data.graph), {
    expanded: query.has("expanded") ? query.getAll("expanded").slice(0, 200).filter(Boolean) : undefined,
    tests: query.get("tests") !== "0",
    packages: query.get("packages") === "1",
  });
});
