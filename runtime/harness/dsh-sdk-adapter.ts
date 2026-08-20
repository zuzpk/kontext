import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import type { HarnessAdapter, HarnessEvent } from "./harness-adapter";

type JsonRpcFrame = { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message?: string } };
type DshEvent = { type?: string; seq?: number; time?: number; data?: { inserted?: Array<{ id?: string }>; chunk?: { type?: string; text?: string; block?: { type?: string; text?: string }; reason?: string; [key: string]: unknown }; message?: { content?: Array<{ type?: string; text?: string }> }; usage?: unknown; error?: unknown } };
type DshAdapterOptions = { command: string; args: string[]; cwd: string; launchCwd: string; provider: string; model: string; env?: Partial<NodeJS.ProcessEnv> };
type ActiveRun = { sessionId: string; messageId?: string; receiptSeen: boolean; idleSeen: boolean; settled: boolean; hasText: boolean; providerError?: string; onEvent: (event: HarnessEvent) => void; resolve: () => void; reject: (error: Error) => void };

/** Supported DSH SDK stdio JSON-RPC adapter. Stdout is reserved for JSON-RPC frames. */
export class DshSdkAdapter implements HarnessAdapter {
  readonly id = "dsh-sdk";
  readonly capabilities = { streaming: true as const, cancelActiveRun: false as const, injectDuringTurn: false as const };
  private child: ChildProcessWithoutNullStreams | null = null;
  private requestId = 0;
  private active: ActiveRun | null = null;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (reason: Error) => void }>();
  private stderr = "";

  constructor(private readonly options: DshAdapterOptions) {}

  async run({ prompt, onEvent }: Parameters<HarnessAdapter["run"]>[0]) {
    if (this.active) throw new Error("The DSH adapter accepts one active run at a time.");
    await this.start();
    const sessionId = crypto.randomUUID();
    let activeRun!: ActiveRun;
    const completed = new Promise<void>((resolve, reject) => { activeRun = { sessionId, receiptSeen: false, idleSeen: false, settled: false, hasText: false, onEvent, resolve: () => { if (!activeRun.settled) { activeRun.settled = true; resolve(); } }, reject: (error) => { if (!activeRun.settled) { activeRun.settled = true; reject(error); } } }; });
    this.active = activeRun;
    try {
      // `session.status: idle` is the authoritative SDK turn boundary. Some
      // DSH versions omit or delay the inbox splice receipt, so never gate the
      // UI completion on it after the root session becomes idle.
      const promptReceipt = this.request("session/prompt", { sessionId, contentBlocks: [{ type: "text", text: prompt }] }) as Promise<{ messageId?: unknown }>;
      void promptReceipt.then((receipt) => {
        if (typeof receipt.messageId === "string") { activeRun.messageId = receipt.messageId; return; }
        if (!activeRun.idleSeen) activeRun.reject(new Error("DSH accepted the prompt without a messageId."));
      }).catch((error: unknown) => { if (!activeRun.idleSeen) activeRun.reject(error instanceof Error ? error : new Error("DSH prompt failed.")); });
      await completed;
      onEvent({ type: "completed", reason: "DSH root session returned to idle." });
      return { sessionId };
    } finally { this.active = null; }
  }

  async dispose() {
    const child = this.child;
    if (!child) return;
    try { await this.request("shutdown", {}); } catch { /* terminate below if graceful shutdown failed */ }
    await new Promise<void>((resolve) => { const timer = setTimeout(() => { child.kill("SIGTERM"); resolve(); }, 1000); child.once("exit", () => { clearTimeout(timer); resolve(); }); });
    this.child = null;
  }

  private async start() {
    if (this.child) return;
    if (!this.options.args.length && !this.options.env?.DSH_CORDIS_CONFIG && !process.env.DSH_CORDIS_CONFIG) throw new Error("DSH SDK launch requires DSH_SDK_ARGS or DSH_CORDIS_CONFIG.");
    const child = spawn(this.options.command, this.options.args, { cwd: this.options.launchCwd, stdio: "pipe", env: { ...process.env, ...this.options.env, DSH_CWD: this.options.cwd } });
    this.child = child;
    child.stderr.on("data", (chunk: Buffer) => { this.stderr = `${this.stderr}${chunk.toString()}`.slice(-4000); });
    child.once("error", (error) => this.failAll(new Error(`Unable to launch DSH SDK runtime: ${error.message}`)));
    createInterface({ input: child.stdout }).on("line", (line) => this.receive(line));
    child.once("exit", (code) => this.failAll(new Error(`DSH SDK runtime exited (${code ?? "signal"}): ${this.stderr}`)));
    const result = await this.request("initialize", { cwd: this.options.cwd, provider: this.options.provider, model: this.options.model }) as { serverInfo?: { name?: unknown } };
    if (result.serverInfo?.name !== "deepseek-harness-sdk-runtime") throw new Error("The launched runtime is not the DeepSeek Harness SDK server.");
  }

  private receive(line: string) {
    let frame: JsonRpcFrame; try { frame = JSON.parse(line) as JsonRpcFrame; } catch { return; }
    if (typeof frame.id === "number") { const pending = this.pending.get(frame.id); if (!pending) return; this.pending.delete(frame.id); if (frame.error) pending.reject(new Error(frame.error.message ?? "DSH JSON-RPC error")); else pending.resolve(frame.result); return; }
    const active = this.active; if (!frame.method || !active) return;
    const params = frame.params as { sessionId?: string; status?: "running" | "idle"; event?: DshEvent } | undefined;
    if (params?.sessionId !== active.sessionId) return;
    if (frame.method === "session.status" && params.status) {
      active.onEvent({ type: "status", status: params.status });
      if (params.status === "idle") { active.idleSeen = true; if (active.providerError) { active.onEvent({ type: "error", message: active.providerError }); active.reject(new Error(active.providerError)); } else active.resolve(); }
      return;
    }
    if (frame.method !== "session.event" || !params.event) return;
    const event = params.event;
    const eventLabel = `DSH event ${event.type ?? "unknown"}${typeof event.seq === "number" ? ` (seq ${event.seq})` : ""}`;
    if (event.type === "assistant/chunk") active.onEvent({ type: "diagnostic", message: `${eventLabel}: ${JSON.stringify(event.data?.chunk ?? null)}` });
    else if (event.type === "assistant/message") active.onEvent({ type: "diagnostic", message: `${eventLabel}: ${JSON.stringify(event.data?.message ?? null)}` });
    else active.onEvent({ type: "diagnostic", message: `${eventLabel}.` });
    if (event.type === "agent/inbox/spliced" && event.data?.inserted?.some((message) => message.id === active.messageId)) active.receiptSeen = true;
    if (event.type === "assistant/chunk") {
      const chunk = event.data?.chunk;
      const text = chunk?.type === "text-delta" || chunk?.type === "reasoning-delta" ? chunk.text : chunk?.type === "block-end" && chunk.block?.type === "text" && !active.hasText ? chunk.block.text : undefined;
      if (text) { active.hasText = true; active.onEvent({ type: "text", text }); }
      const finishError = chunk?.type === "finish" && chunk.reason && typeof chunk.reason === "object" ? (chunk.reason as { kind?: unknown; failure?: { message?: unknown; status?: unknown; code?: unknown } }) : undefined;
      if (finishError?.kind === "error") { const failure = finishError.failure; active.providerError = `Provider error${typeof failure?.status === "number" ? ` (${failure.status})` : ""}${typeof failure?.code === "string" ? ` [${failure.code}]` : ""}: ${typeof failure?.message === "string" ? failure.message : "Unknown provider failure."}`; }
    }
    if (event.type === "assistant/message") {
      const text = event.data?.message?.content?.filter((block) => block.type === "text" && typeof block.text === "string").map((block) => block.text).join("") ?? "";
      if (text) { if (!active.hasText) active.onEvent({ type: "text", text }); active.hasText = true; }
      else if (!active.hasText) active.onEvent({ type: "text", text: "[DSH completed an assistant message with no text content.]" });
    }
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const child = this.child; if (!child) return Promise.reject(new Error("DSH SDK process is not running."));
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`, (error) => { if (error) { this.pending.delete(id); reject(error); } });
    });
  }

  private failAll(error: Error) { this.pending.forEach(({ reject }) => reject(error)); this.pending.clear(); this.active?.reject(error); this.child = null; }
}
