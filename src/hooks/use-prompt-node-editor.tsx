"use client";

import { createContext, useContext, useState } from "react";

type PromptEditor = { updatePrompt: (nodeId: string, prompt: string) => void };
const PromptEditorContext = createContext<PromptEditor | null>(null);

export const PromptEditorProvider = PromptEditorContext.Provider;

export function usePromptNodeEditor(nodeId: string, initialValue: string | undefined) {
  const editor = useContext(PromptEditorContext);
  if (!editor) throw new Error("PromptNode must be rendered inside PromptEditorProvider.");
  const [draft, setDraft] = useState(initialValue ?? "");
  return { draft, setDraft, commit: () => editor.updatePrompt(nodeId, draft.trim() || "hello") };
}
