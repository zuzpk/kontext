import type { GraphDocument } from "../src/lib/kontext";

export function validateGraph(value: unknown): value is GraphDocument {
  if (!value || typeof value !== "object") return false;
  const graph = value as Partial<GraphDocument>;
  if (graph.version !== 1 || typeof graph.revision !== "number" || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return false;
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (!node || typeof node.id !== "string" || !node.id || !node.data || !["root", "assistant", "rule", "skill", "tool", "raw-output"].includes(node.data.kind) || ids.has(node.id)) return false;
    ids.add(node.id);
  }
  return ids.has("root") && graph.nodes.find((node) => node.id === "root")?.data.kind === "root";
}
