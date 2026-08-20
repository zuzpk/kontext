export type HarnessEvent =
  | { type: "status"; status: "running" | "idle" }
  | { type: "text"; text: string }
  | { type: "diagnostic"; message: string }
  | { type: "error"; message: string }
  | { type: "completed"; reason: string };

export type HarnessAdapter = {
  readonly id: string;
  readonly capabilities: { streaming: true; cancelActiveRun: false; injectDuringTurn: false };
  run(input: { prompt: string; onEvent: (event: HarnessEvent) => void }): Promise<{ sessionId: string }>;
  dispose(): Promise<void>;
};
