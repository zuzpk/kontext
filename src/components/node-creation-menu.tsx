"use client";

import type { KontextNode } from "@/lib/kontext";

type Choice = { kind: "prompt"; label: string; detail: string };
type Props = { source: KontextNode; x: number; y: number; query: string; choices: Choice[]; onQuery: (query: string) => void; onChoose: (kind: Choice["kind"]) => void };

export function NodeCreationMenu({ x, y, query, choices, onQuery, onChoose }: Props) {
  return <div className="node-creation-menu" style={{ left: x, top: y }}><input autoFocus placeholder="Search nodes…" value={query} onChange={(event) => onQuery(event.target.value)} />{choices.map((choice) => <button key={choice.kind} onClick={() => onChoose(choice.kind)}><strong>{choice.label}</strong><small>{choice.detail}</small></button>)}</div>;
}
