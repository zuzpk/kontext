import type { HarnessAdapter } from "./harness-adapter";

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export class FakeHarnessAdapter implements HarnessAdapter {
  readonly id = "fake-harness";
  readonly capabilities = { streaming: true as const, cancelActiveRun: false as const, injectDuringTurn: false as const };

  async run({ prompt, onEvent }: Parameters<HarnessAdapter["run"]>[0]) {
    onEvent({ type: "status", status: "running" });
    await wait(350);
    onEvent({ type: "text", text: `Live harness turn accepted. ${prompt.slice(0, 120)}` });
    await wait(450);
    onEvent({ type: "text", text: "Context sources were assembled in deterministic graph order." });
    await wait(350);
    onEvent({ type: "status", status: "idle" });
    onEvent({ type: "completed", reason: "turn completed" });
    return { sessionId: crypto.randomUUID() };
  }

  async dispose() {}
}
