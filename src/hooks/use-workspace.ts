"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addEdge, applyEdgeChanges, applyNodeChanges, type Connection, type EdgeChange, type NodeChange } from "@xyflow/react";
import type { Focus, GraphDocument, KontextEdge, KontextNode, NodeStatus, RunEvent, RunMode } from "@/lib/kontext";
import type { RuntimeEvent } from "@/lib/runtime-protocol";

const runtimeUrl = "http://127.0.0.1:4318";
const socketUrl = "ws://127.0.0.1:4318/v1/canvas";

export function useWorkspace() {
  const [graph, setGraph] = useState<GraphDocument | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("Connecting to the companion runtime…");
  const socket = useRef<WebSocket | null>(null);

  useEffect(() => {
    const connection = new WebSocket(socketUrl); socket.current = connection;
    connection.onopen = () => setMessage("Ready to assemble live context.");
    connection.onmessage = (event) => {
      const payload = JSON.parse(event.data) as { type: string; graph?: GraphDocument; message?: string };
      if (payload.type === "graph.snapshot" && payload.graph) setGraph(payload.graph);
      if (payload.type === "graph.conflict" && payload.graph) { setGraph(payload.graph); setMessage("Graph changed elsewhere. Latest revision loaded."); }
      if (payload.type === "graph.error") setMessage(payload.message ?? "Canvas synchronization failed.");
    };
    connection.onerror = () => setMessage("Start the companion runtime with pnpm kontext:runtime.");
    return () => connection.close();
  }, []);

  const send = useCallback((payload: unknown) => { if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(payload)); else setMessage("Canvas socket is disconnected."); }, []);
  const replaceGraph = useCallback((next: GraphDocument) => send({ type: "graph.replace", graph: next, expectedRevision: next.revision }), [send]);
  const onNodesChange = useCallback((changes: NodeChange<KontextNode>[]) => {
    if (!graph || running) return;
    // Apply every drag frame locally so the controlled React Flow canvas follows
    // the pointer. Persistence is deliberately deferred to onNodeDragStop.
    setGraph((current) => current ? { ...current, nodes: applyNodeChanges(changes, current.nodes) } : current);
  }, [graph, running]);
  const onNodeDragStop = useCallback((_: unknown, node: KontextNode) => { if (graph && !running) send({ type: "node.position", nodeId: node.id, position: node.position, expectedRevision: graph.revision }); }, [graph, running, send]);
  const onEdgesChange = useCallback((changes: EdgeChange<KontextEdge>[]) => {
    if (!graph || running) return;
    const nextEdges = applyEdgeChanges(changes, graph.edges);
    if (nextEdges.length !== graph.edges.length) setMessage("Wire disconnected. Changes sync through the canvas socket.");
    replaceGraph({ ...graph, edges: nextEdges });
  }, [graph, running, replaceGraph]);
  const onConnect = useCallback((connection: Connection) => { if (graph && !running) replaceGraph({ ...graph, edges: addEdge(connection, graph.edges) }); }, [graph, running, replaceGraph]);
  const patchRoot = useCallback((key: "mode" | "focus", value: RunMode | Focus) => { if (graph) replaceGraph({ ...graph, nodes: graph.nodes.map((node) => node.id === "root" ? { ...node, data: { ...node.data, [key]: value } } : node) }); }, [graph, replaceGraph]);
  const toggleNode = useCallback((nodeId: string) => { if (graph && !running) replaceGraph({ ...graph, nodes: graph.nodes.map((node) => node.id === nodeId ? { ...node, data: { ...node.data, muted: !node.data.muted, status: node.data.muted ? "idle" : "muted" } } : node) }); }, [graph, running, replaceGraph]);
  const activeSources = useMemo(() => new Set(graph?.nodes.filter((node) => node.data.status === "active" || node.data.status === "consulted").map((node) => node.id)), [graph]);

  const run = useCallback(async () => {
    if (!graph || running) return; setRunning(true); setEvents([]); setMessage("Live run in progress — every event is being recorded.");
    setGraph((current) => current ? { ...current, nodes: current.nodes.map((node) => ({ ...node, data: { ...node.data, status: node.data.muted ? "muted" : "idle", rawOutput: "" } })) } : current);
    const response = await fetch(`${runtimeUrl}/v1/runs`, { method: "POST" }); if (!response.ok) { setRunning(false); setMessage((await response.json() as { error: string }).error); return; }
    const runInfo = await response.json() as { runId: string }; const source = new EventSource(`${runtimeUrl}/v1/runs/${runInfo.runId}/events`);
    source.onmessage = (messageEvent) => { const event = JSON.parse(messageEvent.data) as RuntimeEvent; const item: RunEvent = { id: `${event.runId}-${event.seq}`, runId: event.runId, timestamp: event.occurredAt, type: event.type as RunEvent["type"], nodeId: event.payload.nodeId, message: event.payload.message }; setEvents((current) => [...current, item]); setGraph((current) => current ? { ...current, nodes: current.nodes.map((node) => { if (node.data.kind === "raw-output") return { ...node, data: { ...node.data, rawOutput: `${node.data.rawOutput ?? ""}${event.occurredAt.slice(11, 19)}  ${event.payload.message}\n` } }; if (node.id !== event.payload.nodeId) return node; const status: NodeStatus = event.type === "node.active" ? "active" : event.type === "node.consulted" ? "consulted" : event.type === "node.completed" ? "done" : event.type === "tool.error" ? "error" : node.data.status; return { ...node, data: { ...node.data, status, rawOutput: `${node.data.rawOutput ?? ""}${event.occurredAt.slice(11, 19)}  ${event.payload.message}\n` } }; }) } : current); if (event.type === "run.completed" || event.type === "run.failed") { setRunning(false); setMessage(event.payload.message); source.close(); } };
    source.onerror = () => setMessage("Lost connection to the companion runtime.");
  }, [graph, running]);

  return { graph, events, running, message, activeSources, onNodesChange, onNodeDragStop, onEdgesChange, onConnect, patchRoot, toggleNode, replaceGraph, run };
}
