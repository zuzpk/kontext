import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import type { HarnessAdapter, HarnessEvent } from "./harness-adapter";

type JsonRpcFrame = { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message?: string } };
type DshEvent = { type?: string; data?: { inserted?: Array<{ id?: string }>; chunk?: { type?: string; text?: string } } };
type DshAdapterOptions = { command: string; args: string[]; cwd: string; provider: string; model: string; env?: NodeJS.ProcessEnv };
type ActiveRun = { sessionId: string; messageId?: string; receiptSeen: boolean; onEvent: (event: HarnessEvent) => void; resolve: () => void; reject: (error: Error) => void };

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
    const completed = new Promise<void>((resolve, reject) => { activeRun = { sessionId, receiptSeen: false, onEvent, resolve, reject }; });
    this.active = activeRun;
    try {
      const receipt = await this.request("session/prompt", { sessionId, contentBlocks: [{ type: "text", text: prompt }] }) as { messageId?: unknown };
      if (typeof receipt.messageId !== "string") throw new Error("DSH accepted the prompt without a messageId.");
      activeRun.messageId = receipt.messageId;
      await completed;
      onEvent({ type: "completed", reason: "DSH prompt receipt was observed and the root session returned to idle." });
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
    const child = spawn(this.options.command, this.options.args, { cwd: this.options.cwd, stdio: "pipe", env: { ...process.env, ...this.options.env, DSH_CWD: this.options.cwd } });
    this.child = child;
    child.stderr.on("data", (chunk: Buffer) => { this.stderr = `${this.stderr}${chunk.toString()}`.slice(-4000); });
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
      if (params.status === "idle" && active.receiptSeen) active.resolve();
      return;
    }
    if (frame.method !== "session.event" || !params.event) return;
    const event = params.event;
    if (event.type === "agent/inbox/spliced" && event.data?.inserted?.some((message) => message.id === active.messageId)) active.receiptSeen = true;
    if (event.type === "assistant/chunk" && event.data?.chunk?.type === "text-delta" && event.data.chunk.text) active.onEvent({ type: "text", text: event.data.chunk.text });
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
