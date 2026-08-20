# Project Brief for Deepseek harness: "Kontext" — a Live Runtime Context Graph

---

## 1. The Problem

AI coding harnesses (Deepseek harness, Deepseek-based agents, etc.) drift on real projects: rules get buried in a wall of prompt text and silently ignored, there's no visibility into what the agent actually has in context at a given moment, and there's no way to steer a run mid-flight without stopping it and re-prompting from scratch.

**Kontext** is a node-based, infinite-canvas, Unreal-Blueprint/n8n-style graph editor where the graph *is a live, running session* against a coding harness — not a diagram you compile once and hand off. Nodes represent context (rules, skills, tool calls, sub-agents) and control flow (branches, ask-user checkpoints). You watch the harness move through the graph in real time, see exactly what context fed the current step, inspect raw output per node, pause/resume individual nodes, and inject new nodes mid-run to steer it.

---

## 2. Core Concept: The Graph Is the Live Session, Not a Compile Target

This is the single most important correction to internalize before building anything: **do not build a "design graph → hit compile → get a static prompt" tool.** That's a batch/offline mental model and it's wrong for this project.

The correct model:

- Opening/running a Kontext workspace starts (or attaches to) a live session with a harness (initially: Deepseek harness, via whatever headless/SDK invocation it supports — investigate this early, see §9).
- The graph's structure determines what context is assembled and in what order **at the moment each turn actually happens**, not ahead of time as a one-shot bundle.
- As the harness works, the canvas visually reflects reality: which node is currently active, which nodes fed context into the active step, how many downstream nodes the active node connects to, and live raw output per node.
- The user can pause the whole run, pause/mute an individual node (excluding its contribution going forward without deleting it), and — critically — **add new nodes while a turn is in flight**, which get picked up as steering input for the harness's next step.
- A static export (graph → markdown/JSON snapshot) is still useful — for git-diffing the Local scope graph, for documentation, for handing a snapshot to a teammate — but it is a **secondary, derived capability**, not the product's reason to exist. Build the live loop first.

---

## 3. Root Node

The root node is the entry point of every graph and now carries two pieces of state, not just a task description:

- **Mode: `Plan` | `Execute`** — a hard toggle. `Plan` mode asks the harness to reason/produce a plan (e.g. a breakdown, a proposed approach, possibly its own sub-graph of proposed steps) without making changes. `Execute` mode is the harness actually doing the work (writing code, running tools, calling sub-agents). This should be switchable mid-session, not just set once at creation — a common flow is "plan, review, then flip to execute."
- **Focus: `Design` | `Backend` | `Component` | `Library` | (extensible)** — declares what kind of unit of work this graph governs. This isn't cosmetic — it should influence what the compiled/live context leads with (e.g. a `Component` focus biases toward UI conventions and prop contracts; a `Backend` focus biases toward API/data-layer conventions) and it's also how Ultra-local scoping (§7) knows what it's scoped *to*.
- Root also still carries the task/objective text from the original spec — keep that.

---

## 4. Node Types

### 4.1 Instruction / Rule node
Freeform content node — rules, requirements, guardrails, security constraints, style conventions. Tag (`kind`: rule/requirement/guardrail/security/style/note) + body text + scope (§7). Same as before, unchanged.

### 4.2 Skill node
Explicitly attached skill/tool doc reference, so the user hand-selects capabilities instead of relying on harness self-discovery. Unchanged from prior spec — but note it's distinct from the new Tool Call node below (§4.3): a Skill node says "the harness has access to this capability/doc"; a Tool Call node says "actually invoke this specific action, with these settings, right now."

### 4.3 Tool Call node (new — explicit sub-tool invocation)
Represents a concrete, parameterized invocation of a tool — e.g. "fetch this webpage," "run this shell command," "read this file" — that the graph explicitly triggers rather than leaving to harness discretion.
- Fields: which tool/action, its parameters (e.g. a URL for a fetch action), and **result handling settings** (e.g. `save to file` vs `in-memory only` — i.e. does the tool's output get persisted to disk or just held as ephemeral context for downstream nodes).
- **Every configurable option on a tool call node should be exposed as a pin (port), not buried in a settings form** — see §5. E.g. a "fetch webpage" node might expose a `url` input pin, and separate output pins for `saved-to-file result` vs `in-memory result` vs `error`, so downstream nodes can be wired to react differently depending on which outcome pin actually fired.
- These nodes have real runtime behavior — when the graph is live and this node executes, it actually performs the action and populates its pins/raw-output with the real result.

### 4.4 Branch / Condition node
Unchanged core idea (named output ports, e.g. `true`/`false` or multi-way) — but now runtime-first: when live, the condition is actually evaluated against real agent/tool output and the graph actually traverses the matching branch (highlighted, see §6), rather than the old "emit both branches labeled" static fallback. Keep the static "both branches labeled" behavior as what happens *only* when exporting a non-live snapshot.

### 4.5 Sub-agent node
Unchanged core idea (role, scope, inherited context, fixed vs. dynamic count with "ask if more needed"). Runtime-first now: when live and this node fires, it actually spawns the sub-agent instance(s) as harness-level sub-sessions/sub-tasks, and the canvas should represent each spawned instance (e.g. as a small badge/counter on the node, or literally rendering ephemeral child nodes for the run's duration — pick whichever is clearer once the canvas has real data to show; flag this as a design decision to review once Phase 1 execution is working, don't over-design it blind).

### 4.6 Ask-User node
Unchanged core idea, but now genuinely blocking at runtime: when the live traversal hits this node, execution actually pauses, the question surfaces to the user in the UI, and the graph resumes (down a matching named branch, if the node has answer-keyed outputs) once the user responds. This was already the "eventual" runtime behavior in the prior draft — it is now the *only* behavior; there's no separate static fallback phase to build first.

### 4.7 Raw Output node (new)
A canvas node whose sole purpose is displaying the harness's raw output stream live — i.e. the actual unfiltered text/tool-call/response stream coming out of the harness during the current turn, not a per-node summary. Collapsible, scrollable, timestamped. There should be exactly one of these per active run (or one per sub-agent session, once sub-agent nodes are spawning real sub-sessions).

### 4.8 Per-node raw output (not a node type — a property every node has)
Every node (rule, skill, tool call, branch, sub-agent, ask-user) needs an expandable "raw output" section showing what actually happened when the harness consulted/executed that specific node this run — e.g. did the harness's response show it used this rule, what did this tool call actually return, what did this branch's condition evaluate to and why. Collapsed by default, expand-in-place on the node (don't force a modal/side-panel for this — keep it on-canvas so it stays spatially tied to the node it belongs to).

### 4.9 Scope container (Global / Local / Ultra-local)
Unchanged from prior spec — see §7.

### 4.10 Comment/group node
Unchanged — non-functional organizational frame.

---

## 5. Pins & Ports Model (generalize this early)

Treat "pin" as a first-class concept, not something special-cased only on branch nodes and tool call nodes:

- Every node has one or more **input pins** (context/data flowing in) and one or more **output pins** (context/data flowing out, or — for branch-like nodes — multiple named outcome pins).
- A node's configurable options (e.g. a tool call's `save vs in-memory` setting) should be represented as **distinct output pins whenever the option changes what downstream nodes receive**, not just as a dropdown in a settings form that downstream nodes can't see or react to. The settings-form-only approach hides information the graph should be making visible and wireable.
- This is exactly the Unreal Blueprint pattern (e.g. a "Cast To" node has separate `Success`/`Failure` execution pins) — lean into it rather than reinventing something weaker.
- Practically: define pins as part of each node type's schema (a node type declares its possible input/output pins, some fixed, some dynamic based on config — e.g. a branch node's pin count depends on how many named outcomes the user defines).

---

## 6. Execution & Visualization Model

This is the payoff feature and needs real design attention, not just "highlight the active node":

- **Node-level play/pause (manual control):** every node has a play/pause toggle controlling whether that node currently participates in the live run at all — pausing a node mutes its contribution to context going forward without deleting it from the graph (think: solo/mute in a DAW, or muting a node in a shader editor).
- **Runtime status (automatic, driven by the orchestrator, distinct from the manual toggle above):** each node has a live status — idle / active-now / recently-consulted / done / errored. The actively-executing node gets a clear visual treatment (glow/pulse/border highlight — whatever reads clearly on a dense canvas, this needs actual visual design attention, don't just slap a color on it and call it done).
- **Context-source highlighting:** while a node is active, highlight the edges/nodes that fed context into it (upstream) so the user can see at a glance "this step knows about X, Y, Z" without opening anything.
- **Connection-count / downstream highlighting:** the active node should visibly show how many nodes it connects onward to (a badge is fine for the count; highlighting the actual edges when active makes the "what happens next" story legible).
- **Global pause/resume** of the whole run, independent of per-node pause.
- All of the above depends on the orchestrator (the backend process driving the harness) emitting structured, real-time events (node started / node finished / branch resolved / tool call result / etc.) that the canvas subscribes to — this needs a live channel between backend and UI (WebSocket or SSE), not polling. Design the event schema early since the whole visualization layer depends on it.

---

## 7. Live Steering (mid-run node injection)

Per your requirement: while the harness's current turn is running, the user can add a new node to the graph, and it gets treated as steering input.

Be honest about the real constraint here rather than assuming it away: most harnesses generate a turn as an atomic unit — you generally can't interrupt token generation mid-stream and splice new instructions into it. The realistic, honest version of "steering" is:

- A node added while a turn is in flight is queued and gets included in context starting the **next** turn/step (not literally mid-generation), unless the target harness specifically exposes an interrupt/injection primitive — investigate this per-harness (§9) rather than assuming it exists.
- The UI should make this queuing state visible (e.g. a newly-added node shows a "queued — will apply next step" indicator until the orchestrator actually picks it up), so the user isn't left guessing whether their injection landed.
- If a harness *does* expose true mid-generation interruption later, treat that as a bonus capability layered on top of the baseline queued-injection behavior, not a v1 requirement.

---

## 8. Copy/Paste

- Standard copy/paste within a single canvas (multi-select → copy → paste, preserving internal edges between copied nodes).
- **Cross-workspace paste**: copying a node (or selection) should serialize to the **system clipboard** as portable JSON (not just in-memory app state), so pasting works between two separate Kontext workspaces/projects open in different windows/tabs, not only within one open canvas. Pasted nodes should get fresh IDs (don't collide with source-workspace IDs) but preserve their content/config and internal edge structure.

---

## 9. Harness Integration (investigate before committing to an interface)

Since the whole product is now "drive a live harness session and expose its internals to a graph," the very first technical spike should be: **what does Deepseek's harness actually expose for steerable, event-emitting, programmatic invocation** — headless mode, SDK, CLI with structured streaming output, ability to inject follow-up input mid-session, ability to inspect sub-agent/tool-call activity as discrete events. Do not design the orchestrator's event schema in a vacuum — do this spike first, then design §6's event model against what's actually real.

---

## 10. Global / Local / Ultra-local Scoping

Unchanged in principle from the prior draft, restated briefly:

- **Global**: user-level, any workspace, persisted at `~/.kontext/global.graph.json`.
- **Local**: this project, persisted at `<project>/.kontext/local.graph.json`, git-friendly/diffable, shareable with a team.
- **Ultra-local**: active only when focus narrows to a specific file/folder — a scope tag on nodes rather than a separate persisted graph, and now also informed by the Root node's `Focus` field (§3).
- Merge order Global → Local → Ultra-local, additive by default, more-local wins only on genuine explicit contradiction, flag contradictions rather than silently resolving them.

---

## 11. Data Model & Storage

- Local-first, file-based, no required account/cloud.
- Graph structure: `~/.kontext/global.graph.json`, `<project>/.kontext/local.graph.json` — plain diffable JSON.
- **New**: since runs are live, you also need a **run/session log**, separate from the static graph file — e.g. `<project>/.kontext/runs/<run-id>.jsonl`, an append-only event log (the same events driving §6's live visualization) so a completed run can be replayed/reviewed later, not just watched live and then lost.
- Define the graph schema *and* the run-event schema up front, together — they're coupled (every node type needs to know what events it can emit).

---

## 12. Export / Static Compile (secondary capability)

Still worth having, now explicitly framed as secondary:

- On-demand export of the current graph state (optionally including last-run raw output per node) to Markdown/JSON — useful for docs, onboarding a teammate, or git-diffing what changed in the Local scope graph over time.
- No expectation that this is the primary interaction loop — it's a "snapshot" button, not the product.

---

## 13. Tech Stack

- **Next.js + React + TypeScript** for the app shell.
- **`@xyflow/react` (React Flow)** for the canvas — still the right call, and its support for custom node types with arbitrary pin layouts fits the pins model in §5 well.
- **A real backend process is now required** (this is the biggest architectural change from the prior draft) — something has to own the live harness session, run the orchestrator loop, and emit events over a WebSocket/SSE channel to the canvas. A local Node process (run alongside the Next.js dev server, or as an API route with a persistent process/child_process managing the harness invocation) is the pragmatic v1 shape — avoid over-architecting this before the harness-integration spike in §9 tells you what's actually possible.
- Zustand (or similar) for canvas-local UI state; the run/event log (§11) is the source of truth for execution state, not client state — the UI should be a thin, reconnectable subscriber to it, so refreshing the page mid-run doesn't lose anything.

---

## 14. Phased Build Plan (revised — live execution is Phase 1, not Phase 3)

**Phase 1 — Minimal live loop, prove the core concept end to end:**
1. Harness integration spike (§9) — figure out what's real before building against assumptions.
2. Graph schema + run-event schema, defined together.
3. Canvas: Root node (with Plan/Execute + Focus), Instruction/Rule node, Skill node only — smallest node set that can produce a meaningful run.
4. Backend orchestrator: takes a graph, drives one live harness turn, emits events.
5. Canvas subscribes to events: active-node highlighting, context-source highlighting (§6) — even in a rough visual form, get this working before polishing it.
6. Per-node play/pause (mute/unmute contribution).
7. Local project persistence (`.kontext/local.graph.json` + run log).

**Phase 2 — Full node set + steering + copy/paste:**
8. Tool Call node with pins (§4.3, §5).
9. Raw Output node + per-node raw output expand/collapse (§4.7, §4.8).
10. Branch node with real runtime condition evaluation.
11. Ask-user node with real blocking/resume.
12. Sub-agent node with real spawning + representation on canvas.
13. Live steering — mid-run node injection with queued-state indicator (§7).
14. Copy/paste, including cross-workspace clipboard paste (§8).
15. Global scope + Global/Local merge with conflict flagging.
16. Ultra-local, per-file/folder targeting.

**Phase 3 — Backlog / polish (see §15 — do not skip documenting these, just sequence them after Phase 1–2):**
17. Static export/compile polish (§12).
18. Multi-harness support (Deepseek, others) once Deepseek harness integration is proven.
19. Run replay from the event log (§11) — watch a past run's visualization again, not just live ones.
20. Any AI-assisted graph editing — explicitly deferred, not rejected outright (see §15), since the tool's core value is deterministic human-authored structure and this needs care if it's ever added.
21. Cloud sync / multiplayer / accounts.

---

## 15. Backlog (v2 candidates — not rejected, just sequenced after core execution works)

- Cloud sync, accounts, multiplayer/collaboration on a shared graph.
- AI-assisted graph editing/suggestions (revisit carefully — don't let it undermine the deterministic, human-authored value proposition without deliberate design).
- Multi-harness support beyond the initial integration target.
- Run replay/history browsing beyond the live view.
- Richer conflict detection between Global/Local scope rules (v1 can rely on the compile/run preview surfacing conflicts for a human to notice; automated detection is a real v2 feature, not a v1 gap to silently ignore).

---

## 16. Explicit Open Questions for Deepseek harness to Raise (don't silently decide these)

- Results of the §9 harness-integration spike — this should shape the orchestrator design, not the other way around.
- Whether sub-agent spawns render as live ephemeral child nodes on the main canvas or as a separate zoomed-in view per sub-agent (§4.5) — decide after Phase 1 gives you real data to look at, not blind.
- Exact visual treatment for "active node" / context-source highlighting (§6) — this is a real design problem on a dense canvas, worth a couple of iterations rather than locking in the first idea.
- Backend process shape (§13) — local long-running Node process vs. something else — once §9's spike clarifies what the harness integration actually requires.
