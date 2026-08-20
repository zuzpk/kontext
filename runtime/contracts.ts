import type { GraphDocument } from "../src/lib/kontext";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type RuntimeEventType = "run.created" | "run.started" | "graph.context-assembled" | "node.active" | "node.consulted" | "node.completed" | "tool.started" | "tool.result" | "tool.error" | "runtime.status" | "runtime.output.delta" | "runtime.diagnostic" | "runtime.error" | "assistant.response" | "run.completed" | "run.failed";

export type RuntimeEvent = {
  schemaVersion: 1;
  runId: string;
  seq: number;
  occurredAt: string;
  type: RuntimeEventType;
  payload: { message: string; nodeId?: string; [key: string]: JsonValue | undefined };
};

export type RunSummary = { runId: string; state: "running" | "completed" | "failed"; graphRevision: number; startedAt: string; endedAt?: string; sessionId?: string; adapterId?: string };
export type GraphSaveRequest = { graph: GraphDocument; expectedRevision: number };
