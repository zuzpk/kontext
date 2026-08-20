import { appendFile, mkdir, open, readFile, readdir, rename } from "node:fs/promises";
import path from "node:path";
import { initialGraph, type GraphDocument } from "../src/lib/kontext";
import type { RuntimeEvent, RunSummary } from "./contracts";

export class RuntimePersistence {
  private readonly stateDirectory: string;
  private readonly graphPath: string;
  private readonly runsDirectory: string;

  constructor(private readonly projectRoot: string) {
    this.stateDirectory = path.join(projectRoot, ".kontext");
    this.graphPath = path.join(this.stateDirectory, "local.graph.json");
    this.runsDirectory = path.join(this.stateDirectory, "runs");
  }

  async graph(): Promise<GraphDocument> {
    try {
      const parsed = JSON.parse(await readFile(this.graphPath, "utf8")) as Partial<GraphDocument>;
      const graph = { ...initialGraph, ...parsed, version: 1 as const, revision: typeof parsed.revision === "number" ? parsed.revision : 0 };
      return { ...graph, nodes: graph.nodes.map((node) => node.id === "root" ? { ...node, type: "prompt", data: { ...node.data, label: "Prompt", mode: node.data.mode ?? "execute", objective: node.data.objective || "hello" } } : node) };
    } catch { return initialGraph; }
  }

  async saveGraph(graph: GraphDocument, expectedRevision: number): Promise<{ ok: true; graph: GraphDocument } | { ok: false; graph: GraphDocument }> {
    const current = await this.graph();
    if (current.revision !== expectedRevision) return { ok: false, graph: current };
    const next = { ...graph, version: 1 as const, revision: current.revision + 1, updatedAt: new Date().toISOString() };
    await this.atomicWrite(this.graphPath, `${JSON.stringify(next, null, 2)}\n`);
    return { ok: true, graph: next };
  }

  async createRun(summary: RunSummary) { await this.atomicWrite(path.join(this.runsDirectory, `${summary.runId}.meta.json`), `${JSON.stringify(summary, null, 2)}\n`); }
  async completeRun(summary: RunSummary) { await this.atomicWrite(path.join(this.runsDirectory, `${summary.runId}.meta.json`), `${JSON.stringify(summary, null, 2)}\n`); }
  async recoverInterruptedRuns() {
    try {
      const names = await readdir(this.runsDirectory);
      await Promise.all(names.filter((name) => name.endsWith(".meta.json")).map(async (name) => {
        const file = path.join(this.runsDirectory, name); const summary = JSON.parse(await readFile(file, "utf8")) as RunSummary;
        if (summary.state === "running") await this.completeRun({ ...summary, state: "failed", endedAt: new Date().toISOString() });
      }));
    } catch { /* no runs directory exists yet */ }
  }
  async appendEvent(event: RuntimeEvent) { await mkdir(this.runsDirectory, { recursive: true }); await appendFile(path.join(this.runsDirectory, `${event.runId}.jsonl`), `${JSON.stringify(event)}\n`, "utf8"); }
  async listRuns(): Promise<RunSummary[]> {
    try {
      const names = await readdir(this.runsDirectory);
      const summaries = await Promise.all(names.filter((name) => name.endsWith(".meta.json")).map(async (name) => JSON.parse(await readFile(path.join(this.runsDirectory, name), "utf8")) as RunSummary));
      return summaries.sort((left, right) => right.startedAt.localeCompare(left.startedAt));
    } catch { return []; }
  }
  async run(runId: string): Promise<RunSummary | null> {
    try { return JSON.parse(await readFile(path.join(this.runsDirectory, `${runId}.meta.json`), "utf8")) as RunSummary; }
    catch { return null; }
  }
  async readEvents(runId: string, after = 0): Promise<RuntimeEvent[]> {
    try { return (await readFile(path.join(this.runsDirectory, `${runId}.jsonl`), "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as RuntimeEvent).filter((event) => event.seq > after); }
    catch { return []; }
  }

  private async atomicWrite(file: string, content: string) {
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const handle = await open(temporary, "w");
    try { await handle.writeFile(content, "utf8"); await handle.sync(); } finally { await handle.close(); }
    await rename(temporary, file);
  }
}
