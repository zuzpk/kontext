"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addEdge, applyEdgeChanges, applyNodeChanges, type Connection, type EdgeChange, type NodeChange } from "@xyflow/react";
import type { Focus, GraphDocument, KontextEdge, KontextNode, NodeStatus, RunEvent, RunMode } from "@/lib/kontext";
import type { RuntimeEvent } from "@/lib/runtime-protocol";
import { useNodeCreationMenu } from "@/hooks/use-node-creation-menu";

const runtimeUrl = "http://127.0.0.1:4318";
const socketUrl = "ws://127.0.0.1:4318/v1/canvas";

export function useWorkspace() {
  const [graph, setGraph] = useState<GraphDocument | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("Connecting to the companion runtime…");
  const [runtime, setRuntime] = useState<{ adapter: { id: string; configured: boolean; capabilities: { streaming: boolean; cancelActiveRun: boolean; injectDuringTurn: boolean } }; session: { activeRunId: string | null; running: boolean } } | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const connectingSourceId = useRef<string | null>(null);
  const flow = useRef<{ screenToFlowPosition(position: { x: number; y: number }): { x: number; y: number } } | null>(null);
  const nodeMenu = useNodeCreationMenu();

  useEffect(() => {
    void fetch(`${runtimeUrl}/v1/health`).then((response) => response.json()).then(setRuntime).catch(() => setMessage("Start the companion runtime with pnpm kontext:runtime."));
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
    const removals = changes.filter((change) => change.type === "remove");
    // React Flow already confirmed every delete set through onBeforeDelete.
    // Apply all interaction frames locally, but persist semantic mutations.
    const nextNodes = applyNodeChanges(changes, graph.nodes);
    setGraph((current) => current ? { ...current, nodes: nextNodes } : current);
    if (removals.length) {
      const removedIds = new Set(removals.map((change) => change.id));
      replaceGraph({ ...graph, nodes: nextNodes, edges: graph.edges.filter((edge) => !removedIds.has(edge.source) && !removedIds.has(edge.target)) });
      setMessage("Node deletion saved through the canvas socket.");
    }
  }, [graph, running, replaceGraph]);
  const onNodeDragStop = useCallback((_: unknown, node: KontextNode) => { if (graph && !running) send({ type: "node.position", nodeId: node.id, position: node.position, expectedRevision: graph.revision }); }, [graph, running, send]);
  const confirmDeletion = useCallback(async ({ nodes, edges }: { nodes: KontextNode[]; edges: KontextEdge[] }) => {
    if (running) return false;
    if (nodes.length) return window.confirm(`Delete ${nodes.length === 1 ? "this node" : `${nodes.length} nodes`} and ${edges.length === 1 ? "its connected wire" : `${edges.length} connected wires`}?`);
    return window.confirm(`Disconnect ${edges.length === 1 ? "this wire" : `${edges.length} wires`}?`);
  }, [running]);
  const onEdgesChange = useCallback((changes: EdgeChange<KontextEdge>[]) => {
    if (!graph || running) return;
    const removals = changes.filter((change) => change.type === "remove");
    const nextEdges = applyEdgeChanges(changes, graph.edges);
    if (removals.length) setMessage("Wire disconnected. Changes sync through the canvas socket.");
    replaceGraph({ ...graph, edges: nextEdges });
  }, [graph, running, replaceGraph]);
  const onConnect = useCallback((connection: Connection) => { if (graph && !running) replaceGraph({ ...graph, edges: addEdge(connection, graph.edges) }); }, [graph, running, replaceGraph]);
  const patchRoot = useCallback((key: "mode" | "focus", value: RunMode | Focus) => { if (graph) replaceGraph({ ...graph, nodes: graph.nodes.map((node) => node.id === "root" ? { ...node, data: { ...node.data, [key]: value } } : node) }); }, [graph, replaceGraph]);
  const updatePrompt = useCallback((nodeId: string, objective: string) => { if (graph) replaceGraph({ ...graph, nodes: graph.nodes.map((node) => node.id === nodeId ? { ...node, data: { ...node.data, label: node.data.kind === "root" ? "Prompt" : "Follow-up prompt", objective } } : node) }); }, [graph, replaceGraph]);
  const onConnectStart = useCallback((_: MouseEvent | TouchEvent, params: { nodeId: string | null; handleType: "source" | "target" | null }) => { connectingSourceId.current = params.handleType === "source" ? params.nodeId : null; }, []);
  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent) => {
    const source = graph?.nodes.find((node) => node.id === connectingSourceId.current);
    connectingSourceId.current = null;
    if (!source || running || !(event.target instanceof Element) || !event.target.closest(".react-flow__pane")) return;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    nodeMenu.open(source, point.clientX, point.clientY);
  }, [graph, running, nodeMenu]);
  const onInit = useCallback((instance: { screenToFlowPosition(position: { x: number; y: number }): { x: number; y: number } }) => { flow.current = instance; }, []);
  const createFollowUpPrompt = useCallback((source: KontextNode, screenPosition: { x: number; y: number }) => {
    if (!graph || running) return;
    const position = flow.current?.screenToFlowPosition(screenPosition) ?? screenPosition;
    const node: KontextNode = { id: crypto.randomUUID(), type: "prompt", position, data: { kind: "root", label: "Follow-up prompt", status: "idle", mode: "execute", focus: "component", objective: "" } };
    replaceGraph({ ...graph, nodes: [...graph.nodes, node], edges: [...graph.edges, { id: `${source.id}-${node.id}`, source: source.id, target: node.id }] });
    nodeMenu.close();
  }, [graph, running, replaceGraph, nodeMenu]);
  const toggleNode = useCallback((nodeId: string) => { if (graph && !running) replaceGraph({ ...graph, nodes: graph.nodes.map((node) => node.id === nodeId ? { ...node, data: { ...node.data, muted: !node.data.muted, status: node.data.muted ? "idle" : "muted" } } : node) }); }, [graph, running, replaceGraph]);
  const activeSources = useMemo(() => new Set(graph?.nodes.filter((node) => node.data.status === "active" || node.data.status === "consulted").map((node) => node.id)), [graph]);
  const contextEdgeIds = useMemo(() => new Set(graph?.edges.filter((edge) => activeSources.has(edge.source) || activeSources.has(edge.target)).map((edge) => edge.id)), [graph, activeSources]);

  const run = useCallback(async () => {
    if (!graph || running) return; setRunning(true); setEvents([]); setMessage("Live run in progress — every event is being recorded.");
    setGraph((current) => current ? { ...current, nodes: current.nodes.map((node) => ({ ...node, data: { ...node.data, status: node.data.muted ? "muted" : "idle", rawOutput: "" } })) } : current);
    const response = await fetch(`${runtimeUrl}/v1/runs`, { method: "POST" }); if (!response.ok) { setRunning(false); setMessage((await response.json() as { error: string }).error); return; }
    const runInfo = await response.json() as { runId: string }; const source = new EventSource(`${runtimeUrl}/v1/runs/${runInfo.runId}/events`);
    source.onmessage = (messageEvent) => { const event = JSON.parse(messageEvent.data) as RuntimeEvent; const item: RunEvent = { id: `${event.runId}-${event.seq}`, runId: event.runId, timestamp: event.occurredAt, type: event.type as RunEvent["type"], nodeId: event.payload.nodeId, message: event.payload.message }; setEvents((current) => [...current, item]); setGraph((current) => current ? { ...current, nodes: current.nodes.map((node) => { if (node.data.kind === "raw-output") return { ...node, data: { ...node.data, rawOutput: `${node.data.rawOutput ?? ""}${event.occurredAt.slice(11, 19)}  ${event.payload.message}\n` } }; if (node.id !== event.payload.nodeId) return node; const status: NodeStatus = event.type === "node.active" ? "active" : event.type === "node.consulted" ? "consulted" : event.type === "node.completed" ? "done" : event.type === "runtime.status" && node.id === "root" ? (event.payload.message.includes("running") ? "active" : "done") : event.type === "tool.error" ? "error" : node.data.status; return { ...node, data: { ...node.data, status, rawOutput: `${node.data.rawOutput ?? ""}${event.occurredAt.slice(11, 19)}  ${event.payload.message}\n` } }; }) } : current); if (event.type === "run.completed" || event.type === "run.failed") { setRunning(false); setMessage(event.payload.message); socket.current?.send(JSON.stringify({ type: "graph.request" })); source.close(); } };
    source.onerror = () => setMessage("Lost connection to the companion runtime.");
  }, [graph, running]);

  return { graph, events, running, message, runtime, activeSources, contextEdgeIds, onNodesChange, onNodeDragStop, confirmDeletion, onEdgesChange, onConnect, onConnectStart, onConnectEnd, onInit, patchRoot, updatePrompt, toggleNode, replaceGraph, run, nodeMenu, createFollowUpPrompt };
}
