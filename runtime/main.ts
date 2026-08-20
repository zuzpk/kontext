import { createServer } from "node:http";
import path from "node:path";
import { FakeHarnessAdapter } from "./harness/fake-harness-adapter";
import { DshSdkAdapter } from "./harness/dsh-sdk-adapter";
import { RunOrchestrator } from "./orchestrator";
import { RuntimePersistence } from "./persistence";
import type { GraphSaveRequest, RuntimeEvent } from "./contracts";
import { validateGraph } from "./graph-validation";
import { attachCanvasSync } from "./ws-sync";

const argument = (flag: string, fallback: string) => process.argv[process.argv.indexOf(flag) + 1] || fallback;
const projectRoot = path.resolve(argument("--project", "."));
const port = Number(argument("--port", "4318"));
const persistence = new RuntimePersistence(projectRoot);
const liveDsh = process.env.KONTEXT_HARNESS === "dsh";
const dshCheckout = "/Users/kamranwajdani/Desktop/@echo/deepseek-harness";
const dshConfig = process.env.DSH_CORDIS_CONFIG ?? path.join(dshCheckout, "python/sdk-runtime/src/deepseek_harness_runtime/runtime/kontext.cordis.yml");
const adapter = liveDsh
  ? new DshSdkAdapter({
      command: process.env.DSH_SDK_COMMAND ?? "pnpm",
      args: (process.env.DSH_SDK_ARGS ?? `exec tsx ${dshCheckout}/packages/examples/jsonrpc-demo/src/bin.ts`).split(" ").filter(Boolean).concat(dshConfig ? [dshConfig] : []),
      cwd: projectRoot,
      launchCwd: dshCheckout,
      // Resolve provider/model from the active DSH Web settings unless explicitly overridden.
      provider: process.env.DSH_PROVIDER ?? "zuzecho",
      model: process.env.DSH_MODEL ?? "auto",
      env: dshConfig ? { DSH_CORDIS_CONFIG: dshConfig, DSH_HOME: process.env.DSH_HOME ?? "/Users/kamranwajdani/.dsh", DSH_SESSION_ROOT: `${projectRoot}/.kontext/dsh-sessions` } : undefined,
    })
  : new FakeHarnessAdapter();
const orchestrator = new RunOrchestrator(persistence, adapter, projectRoot);

const respond = (response: import("node:http").ServerResponse, status: number, payload: unknown) => { response.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "http://localhost:3005" }); response.end(JSON.stringify(payload)); };
const readBody = async (request: import("node:http").IncomingMessage) => new Promise<string>((resolve, reject) => { let value = ""; request.on("data", (chunk) => { value += chunk; }); request.on("end", () => resolve(value)); request.on("error", reject); });

void persistence.recoverInterruptedRuns();

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
  if (request.method === "OPTIONS") { response.writeHead(204, { "Access-Control-Allow-Origin": "http://localhost:3005", "Access-Control-Allow-Methods": "GET,PUT,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" }); response.end(); return; }
  if (request.method === "GET" && url.pathname === "/v1/health") {
    const dshConfigured = adapter.id === "dsh-sdk" && Boolean(dshConfig);
    respond(response, 200, { adapter: { id: adapter.id, capabilities: adapter.capabilities, configured: adapter.id === "fake-harness" || dshConfigured }, session: orchestrator.status, projectRoot }); return;
  }
  if (request.method === "GET" && url.pathname === "/v1/graph") { respond(response, 200, await persistence.graph()); return; }
  if (request.method === "PUT" && url.pathname === "/v1/graph") {
    const input = JSON.parse(await readBody(request)) as GraphSaveRequest;
    if (!Number.isInteger(input.expectedRevision) || !validateGraph(input.graph)) { respond(response, 400, { error: "Invalid Phase 1 graph document." }); return; }
    const saved = await persistence.saveGraph(input.graph, input.expectedRevision); respond(response, saved.ok ? 200 : 409, saved); return;
  }
  if (request.method === "GET" && url.pathname === "/v1/runs") { respond(response, 200, await persistence.listRuns()); return; }
  const runMatch = url.pathname.match(/^\/v1\/runs\/([^/]+)$/);
  if (request.method === "GET" && runMatch) { const run = await persistence.run(runMatch[1]); if (!run) { respond(response, 404, { error: "Run not found." }); return; } respond(response, 200, { summary: run, events: await persistence.readEvents(runMatch[1]) }); return; }
  if (request.method === "POST" && url.pathname === "/v1/runs") {
    const graph = await persistence.graph();
    try { const run = await orchestrator.start(graph); respond(response, 201, run); } catch (error) { respond(response, 409, { error: error instanceof Error ? error.message : "Unable to start run." }); } return;
  }
  const eventMatch = url.pathname.match(/^\/v1\/runs\/([^/]+)\/events$/);
  if (request.method === "GET" && eventMatch) {
    const runId = eventMatch[1]; response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "Access-Control-Allow-Origin": "http://localhost:3005" }); response.write(": connected\n\n");
    const lastSequence = Number(request.headers["last-event-id"] ?? 0);
    for (const event of await persistence.readEvents(runId, lastSequence)) response.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
    const listener = (event: RuntimeEvent) => response.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
    const unsubscribe = orchestrator.subscribe(runId, listener); request.on("close", unsubscribe); return;
  }
  respond(response, 404, { error: "Not found" });
});

const closeCanvasSync = attachCanvasSync(server, persistence);
server.listen(port, () => console.log(`Kontext runtime listening on http://127.0.0.1:${port} for ${projectRoot}`));
const shutdown = () => { closeCanvasSync(); server.close(() => { void adapter.dispose().finally(() => process.exit(0)); }); }; process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
