import type { Edge, Node } from "@xyflow/react";

export type RunMode = "plan" | "execute";
export type Focus = "design" | "backend" | "component" | "library";
export type NodeKind = "root" | "assistant" | "rule" | "skill" | "tool" | "raw-output";
export type NodeStatus = "idle" | "queued" | "active" | "consulted" | "done" | "error" | "muted";

export type KontextNodeData = {
  kind: NodeKind;
  label: string;
  status: NodeStatus;
  muted?: boolean;
  body?: string;
  tag?: "rule" | "requirement" | "guardrail" | "security" | "style" | "note";
  skill?: string;
  mode?: RunMode;
  focus?: Focus;
  objective?: string;
  rawOutput?: string;
  tool?: "fetch" | "read-file";
  url?: string;
  filePath?: string;
  resultHandling?: "memory" | "file";
};

export type KontextNode = Node<KontextNodeData>;
export type KontextEdge = Edge;

export type GraphDocument = {
  version: 1;
  revision: number;
  updatedAt: string;
  nodes: KontextNode[];
  edges: KontextEdge[];
};

export type RunEventType =
  | "run.created"
  | "run.started"
  | "graph.context-assembled"
  | "node.active"
  | "node.consulted"
  | "node.completed"
  | "tool.started"
  | "tool.result"
  | "tool.error"
  | "runtime.status"
  | "runtime.output.delta"
  | "runtime.diagnostic"
  | "runtime.error"
  | "assistant.response"
  | "run.completed"
  | "run.failed";

export type RunEvent = {
  id: string;
  runId: string;
  timestamp: string;
  type: RunEventType;
  nodeId?: string;
  message: string;
};

export const initialGraph: GraphDocument = {
  version: 1,
  revision: 0,
  updatedAt: new Date().toISOString(),
  nodes: [
    {
      id: "root",
      type: "prompt",
      position: { x: 120, y: 230 },
      data: {
        kind: "root",
        label: "Prompt",
        status: "idle",
        mode: "execute",
        focus: "component",
        objective: "hello",
      },
    },
    {
      id: "rule-runtime",
      type: "kontext",
      position: { x: 490, y: 110 },
      data: {
        kind: "rule",
        label: "Runtime-first",
        status: "idle",
        tag: "guardrail",
        body: "Do not compile a static prompt. Assemble context at each live step.",
      },
    },
    {
      id: "skill-dsh",
      type: "kontext",
      position: { x: 490, y: 390 },
      data: {
        kind: "skill",
        label: "DeepSeek Harness",
        status: "idle",
        skill: "SDK runtime integration",
        body: "Preserve structured runtime events as the source of truth for the session.",
      },
    },
  ],
  edges: [
    { id: "root-runtime", source: "root", target: "rule-runtime" },
    { id: "root-dsh", source: "root", target: "skill-dsh" },
  ],
};
