import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { initialGraph } from "../src/lib/kontext";
import { FakeHarnessAdapter } from "./harness/fake-harness-adapter";
import { RunOrchestrator } from "./orchestrator";
import { RuntimePersistence } from "./persistence";

async function run() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kontext-runtime-"));
  try {
    const persistence = new RuntimePersistence(root);
    const saved = await persistence.saveGraph(initialGraph, 0);
    assert.equal(saved.ok, true);
    if (!saved.ok) throw new Error("Initial graph save failed.");
    assert.equal(saved.graph.revision, 1);
    const conflict = await persistence.saveGraph(initialGraph, 0);
    assert.equal(conflict.ok, false);
    const orchestrator = new RunOrchestrator(persistence, new FakeHarnessAdapter(), root);
    const runSummary = await orchestrator.start(saved.graph);
    await new Promise((resolve) => setTimeout(resolve, 1600));
    const events = await persistence.readEvents(runSummary.runId);
    assert.ok(events.some((event) => event.type === "run.completed"));
    const log = await readFile(path.join(root, ".kontext", "runs", `${runSummary.runId}.jsonl`), "utf8");
    assert.ok(log.includes("runtime.output.delta"));
    console.log("Kontext runtime self-check passed.");
  } finally { await rm(root, { recursive: true, force: true }); }
}

void run();
