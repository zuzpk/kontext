# Kontext

Kontext is a local-first live runtime context graph for coding harnesses.

## Phase 1

The current implementation provides a persisted React Flow workspace (Root, Rule, and Skill context sources), a separate local companion runtime, revision-safe graph writes, append-only run logs, and reconnectable SSE event delivery.

```bash
pnpm kontext:runtime
pnpm dev
```

Open `http://localhost:3005`. The runtime listens at `http://127.0.0.1:4318`.

## Harness modes

The runtime uses the deterministic fake adapter by default, which makes the UI and persistence flow usable without credentials:

```bash
pnpm kontext:runtime
```

To use the supported DeepSeek Harness SDK JSON-RPC runtime, configure a valid DSH JSON-RPC carrier and Cordis configuration, then start Kontext with:

```bash
KONTEXT_HARNESS=dsh \
# Reuses the active DSH Web provider/model settings from ~/.dsh/settings.yaml
KONTEXT_HARNESS=dsh \
DSH_PROVIDER=zuzecho \
DSH_MODEL=auto \
DSH_MODEL=deepseek-v4-flash \
DEEPSEEK_API_KEY=... \
pnpm kontext:runtime
```

`dsh-jsonrpc-agent` must be a JSON-RPC serving composition; stdout is reserved exclusively for newline-delimited JSON-RPC. The adapter validates the `initialize` handshake, sends `session/prompt`, waits for the durable `agent/inbox/spliced` receipt for that prompt, and completes only when that root session returns to `idle`.

The supported SDK protocol has no per-turn cancellation or mid-generation injection. In Phase 1, pause/steering is therefore only truthful between turns; injected context is queued for the next turn.

## Storage

- `.kontext/local.graph.json` — shareable project graph
- `.kontext/runs/<run-id>.jsonl` — append-only execution log
- `.kontext/runs/<run-id>.meta.json` — run metadata, graph revision, adapter/session details

## Verification

```bash
pnpm test:runtime
pnpm lint
pnpm build
```
