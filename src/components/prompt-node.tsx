"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { KontextNode } from "@/lib/kontext";
import { useNodeRawOutput } from "@/hooks/use-node-raw-output";
import { usePromptNodeEditor } from "@/hooks/use-prompt-node-editor";

export function PromptNode({ id, data, selected }: NodeProps<KontextNode>) {
  const raw = useNodeRawOutput();
  const prompt = usePromptNodeEditor(id, data.objective);
  return <article className={`graph-node root node-${data.status} ${selected ? "selected" : ""}`}><Handle type="target" position={Position.Left} /><header><span className="node-glyph">◎</span><div><p className="node-kicker">ROOT PROMPT</p><h3>Prompt</h3></div><i className="node-status" /></header><div className="chips"><span>{data.mode}</span><span>{data.focus}</span></div><textarea className="prompt-node-input nodrag nowheel" value={prompt.draft} onChange={(event) => prompt.setDraft(event.target.value)} onBlur={prompt.commit} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.currentTarget.blur(); } }} placeholder="Enter a prompt…" />{data.rawOutput && <><button className="raw-button" onClick={raw.toggle}>Raw output <b>{raw.isOpen ? "−" : "+"}</b></button>{raw.isOpen && <pre>{data.rawOutput}</pre>}</>}<Handle type="source" position={Position.Right} /></article>;
}
