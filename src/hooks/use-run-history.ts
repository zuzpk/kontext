"use client";

import { useCallback, useState } from "react";
import type { RuntimeEvent } from "@/lib/runtime-protocol";

type RunSummary = { runId: string; state: "running" | "completed" | "failed"; graphRevision: number; startedAt: string; endedAt?: string; adapterId?: string };
const runtimeUrl = "http://127.0.0.1:4318";

export function useRunHistory() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selected, setSelected] = useState<{ summary: RunSummary; events: RuntimeEvent[] } | null>(null);
  const [open, setOpen] = useState(false);
  const refresh = useCallback(async () => { try { setRuns(await (await fetch(`${runtimeUrl}/v1/runs`)).json() as RunSummary[]); } catch { setRuns([]); } }, []);
  const openHistory = useCallback(() => { setOpen(true); void refresh(); }, [refresh]);
  const inspect = useCallback(async (runId: string) => { const response = await fetch(`${runtimeUrl}/v1/runs/${runId}`); if (!response.ok) return; setSelected(await response.json() as { summary: RunSummary; events: RuntimeEvent[] }); setOpen(true); }, []);
  return { runs, selected, open, setOpen, inspect, refresh, openHistory };
}
