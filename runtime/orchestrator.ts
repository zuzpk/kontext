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
      const enabled = graph.nodes.filter((node) => !node.data.muted && node.data.kind !== "raw-output");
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
      const prompt = context.join("\n");
      const harnessRun = await this.adapter.run({ prompt, onEvent: (event) => { void (async () => { if (event.type === "status") await emit("runtime.status", `Harness status: ${event.status}.`); if (event.type === "text") await emit("runtime.output.delta", event.text); })(); } });
      const complete = { ...summary, state: "completed" as const, endedAt: new Date().toISOString(), sessionId: harnessRun.sessionId, adapterId: this.adapter.id }; await this.persistence.completeRun(complete); await emit("run.completed", "Harness turn completed.");
    } catch (error) {
      const failed = { ...summary, state: "failed" as const, endedAt: new Date().toISOString() }; await this.persistence.completeRun(failed); await emit("run.failed", error instanceof Error ? error.message : "Run failed.");
    } finally { this.activeRun = null; }
  }
}
