import type { GraphDocument } from "../src/lib/kontext";
import type { RunSummary, RuntimeEvent, RuntimeEventType } from "./contracts";
import type { HarnessAdapter } from "./harness/harness-adapter";
import { RuntimePersistence } from "./persistence";
import { executeTool } from "./tool-executor";

type Listener = (event: RuntimeEvent) => void;

export class RunOrchestrator {
  private activeRun: string | null = null;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(private readonly persistence: RuntimePersistence, private readonly adapter: HarnessAdapter, private readonly projectRoot: string) {}

  get status() { return { activeRunId: this.activeRun, running: this.activeRun !== null }; }
  subscribe(runId: string, listener: Listener) { const group = this.listeners.get(runId) ?? new Set<Listener>(); group.add(listener); this.listeners.set(runId, group); return () => group.delete(listener); }
  async start(graph: GraphDocument): Promise<RunSummary> {
    if (this.activeRun) throw new Error("A run is already active.");
    const runId = crypto.randomUUID(); this.activeRun = runId;
    const summary: RunSummary = { runId, state: "running", graphRevision: graph.revision, startedAt: new Date().toISOString() };
    await this.persistence.createRun(summary);
    void this.execute(runId, graph, summary);
    return summary;
  }

  private async execute(runId: string, graph: GraphDocument, summary: RunSummary) {
    let sequence = 0;
    let emission = Promise.resolve();
    const emit = async (type: RuntimeEventType, message: string, nodeId?: string) => {
      const event: RuntimeEvent = { schemaVersion: 1, runId, seq: ++sequence, occurredAt: new Date().toISOString(), type, payload: { message, nodeId } };
      emission = emission.then(async () => { await this.persistence.appendEvent(event); this.listeners.get(runId)?.forEach((listener) => listener(event)); });
      await emission;
    };
    try {
      await emit("run.created", "Run created from an immutable graph revision.");
      await emit("run.started", "Companion orchestrator started a live harness turn.");
      const promptNodes = graph.nodes.filter((node) => node.type === "prompt" && !node.data.muted);
      const parentsOf = (nodeId: string) => graph.edges.filter((edge) => edge.target === nodeId).map((edge) => edge.source);
      const ancestryDepth = (nodeId: string, visited = new Set<string>()): number => {
        if (visited.has(nodeId)) return 0;
        visited.add(nodeId);
        const parents = parentsOf(nodeId);
        return parents.length ? 1 + Math.max(...parents.map((parent) => ancestryDepth(parent, new Set(visited)))) : 0;
      };
      // A prompt remains runnable until it has produced its own Assistant Response.
      // Among all open prompts, choose the deepest branch; this is unbounded.
      const openPrompts = promptNodes.filter((node) => !graph.edges.some((edge) => edge.source === node.id && graph.nodes.some((candidate) => candidate.id === edge.target && candidate.data.kind === "assistant")));
      const activePrompt = [...openPrompts].sort((left, right) => ancestryDepth(right.id) - ancestryDepth(left.id))[0] ?? promptNodes.find((node) => node.id === "root") ?? promptNodes[0];
      const lineage = new Set<string>();
      const visitParents = (nodeId: string) => { for (const parent of parentsOf(nodeId)) { if (!lineage.has(parent)) { lineage.add(parent); visitParents(parent); } } };
      if (activePrompt) visitParents(activePrompt.id);
      const enabled = graph.nodes.filter((node) => !node.data.muted && node.data.kind !== "raw-output" && (node.id === activePrompt?.id || lineage.has(node.id) || node.data.kind === "rule" || node.data.kind === "skill" || node.data.kind === "tool"));
      const context: string[] = [];
      for (const node of enabled) {
        await emit("node.active", `Consulting ${node.data.label}.`, node.id);
        if (node.data.kind === "tool") {
          await emit("tool.started", `Running ${node.data.tool} through its configured pins.`, node.id);
          try { const result = await executeTool(node, this.projectRoot); await emit("tool.result", result, node.id); context.push(`[tool:${node.data.tool}] ${node.data.label}: ${result}`); }
          catch (error) { await emit("tool.error", error instanceof Error ? error.message : "Tool failed.", node.id); }
        } else { const value = node.data.body ?? node.data.objective ?? node.data.skill ?? "Context source assembled."; await emit("node.consulted", value, node.id); context.push(`[${node.data.kind}] ${node.data.label}: ${value}`); }
        await emit("node.completed", `${node.data.label} added to the harness context.`, node.id);
      }
      await emit("graph.context-assembled", `${enabled.length} enabled context sources were assembled.`);
      const promptText = activePrompt?.data.objective?.trim() || "hello";
      const prompt = lineage.size ? `${context.join("\n")}\n\n[follow-up prompt] ${promptText}` : promptText;
      const response: string[] = [];
      const diagnostics: string[] = [];
      const harnessRun = await this.adapter.run({ prompt, onEvent: (event) => { void (async () => { if (event.type === "status") await emit("runtime.status", `Harness status: ${event.status}.`); if (event.type === "text") { response.push(event.text); await emit("runtime.output.delta", event.text); } if (event.type === "diagnostic") { diagnostics.push(event.message); await emit("runtime.diagnostic", event.message); } if (event.type === "error") await emit("runtime.error", event.message); })(); } });
      await emission;
      const assistantText = response.join("").trim() || `No text was emitted by DeepSeek Harness.\n\nProtocol diagnostics:\n${diagnostics.length ? diagnostics.map((item) => `- ${item}`).join("\n") : "- DSH reported the turn as idle without assistant/chunk or assistant/message text."}`;
      await emit("assistant.response", assistantText);
      const current = await this.persistence.graph();
      const promptNode = current.nodes.find((node) => node.id === activePrompt?.id) ?? current.nodes.find((node) => node.id === "root");
      if (promptNode) {
        const assistantId = crypto.randomUUID();
        const assistantNode = { id: assistantId, type: "kontext" as const, position: { x: promptNode.position.x + 390, y: promptNode.position.y + 10 }, data: { kind: "assistant" as const, label: "Assistant response", status: "done" as const, body: assistantText, rawOutput: assistantText } };
        await this.persistence.saveGraph({ ...current, nodes: [...current.nodes, assistantNode], edges: [...current.edges, { id: `${promptNode.id}-response-${assistantId}`, source: promptNode.id, target: assistantId }] }, current.revision);
      }
      const complete = { ...summary, state: "completed" as const, endedAt: new Date().toISOString(), sessionId: harnessRun.sessionId, adapterId: this.adapter.id }; await this.persistence.completeRun(complete); await emit("run.completed", "Harness turn completed.");
    } catch (error) {
      const failed = { ...summary, state: "failed" as const, endedAt: new Date().toISOString() }; await this.persistence.completeRun(failed); await emit("run.failed", error instanceof Error ? error.message : "Run failed.");
    } finally { this.activeRun = null; }
  }
}
