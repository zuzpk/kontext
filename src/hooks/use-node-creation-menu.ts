"use client";

import { useCallback, useMemo, useState } from "react";
import type { KontextNode } from "@/lib/kontext";

type Menu = { source: KontextNode; x: number; y: number } | null;
const choices = [{ kind: "prompt" as const, label: "Follow-up Prompt", detail: "Continue this conversation" }];

export function useNodeCreationMenu() {
  const [menu, setMenu] = useState<Menu>(null);
  const [query, setQuery] = useState("");
  const open = useCallback((source: KontextNode, x: number, y: number) => { setQuery(""); setMenu({ source, x, y }); }, []);
  const close = useCallback(() => setMenu(null), []);
  const available = useMemo(() => choices.filter((choice) => choice.label.toLowerCase().includes(query.toLowerCase())), [query]);
  return { menu, query, setQuery, open, close, available };
}
