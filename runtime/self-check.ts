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
    assert.ok(events.some((event) => event.type === "assistant.response"));
    const listed = await persistence.listRuns();
    assert.ok(listed.some((run) => run.runId === runSummary.runId));
    assert.equal((await persistence.run(runSummary.runId))?.runId, runSummary.runId);
    const afterFirstRun = await persistence.graph();
    assert.ok(afterFirstRun.nodes.some((node) => node.data.kind === "assistant"));
    const firstAssistant = afterFirstRun.nodes.find((node) => node.data.kind === "assistant");
    assert.ok(firstAssistant);
    const followUp = { id: "follow-up", type: "prompt" as const, position: { x: 900, y: 230 }, data: { kind: "root" as const, label: "Follow-up prompt", status: "idle" as const, objective: "What is 2 + 78?" } };
    const chained = await persistence.saveGraph({ ...afterFirstRun, nodes: [...afterFirstRun.nodes, followUp], edges: [...afterFirstRun.edges, { id: "assistant-follow-up", source: firstAssistant.id, target: followUp.id }] }, afterFirstRun.revision);
    assert.equal(chained.ok, true);
    if (!chained.ok) throw new Error("Follow-up graph save failed.");
    await orchestrator.start(chained.graph);
    await new Promise((resolve) => setTimeout(resolve, 1600));
    const afterSecondRun = await persistence.graph();
    const secondAssistant = afterSecondRun.nodes.find((node) => node.data.kind === "assistant" && afterSecondRun.edges.some((edge) => edge.source === followUp.id && edge.target === node.id));
    assert.ok(secondAssistant, "Second run must attach its response to the follow-up prompt.");
    const thirdPrompt = { ...followUp, id: "third-prompt", position: { x: 1290, y: 230 }, data: { ...followUp.data, objective: "Continue with one more fact." } };
    const threeTurns = await persistence.saveGraph({ ...afterSecondRun, nodes: [...afterSecondRun.nodes, thirdPrompt], edges: [...afterSecondRun.edges, { id: "second-third", source: secondAssistant.id, target: thirdPrompt.id }] }, afterSecondRun.revision);
    assert.equal(threeTurns.ok, true);
    if (!threeTurns.ok) throw new Error("Third prompt graph save failed.");
    await orchestrator.start(threeTurns.graph);
    await new Promise((resolve) => setTimeout(resolve, 1600));
    const afterThirdRun = await persistence.graph();
    assert.ok(afterThirdRun.nodes.some((node) => node.data.kind === "assistant" && afterThirdRun.edges.some((edge) => edge.source === thirdPrompt.id && edge.target === node.id)), "Third run must attach to the deepest prompt.");
    const log = await readFile(path.join(root, ".kontext", "runs", `${runSummary.runId}.jsonl`), "utf8");
    assert.ok(log.includes("runtime.output.delta"));
    console.log("Kontext runtime self-check passed.");
  } finally { await rm(root, { recursive: true, force: true }); }
}

void run();
