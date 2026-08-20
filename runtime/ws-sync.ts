import { WebSocketServer, type WebSocket } from "ws";
import type { Server } from "node:http";
import type { GraphDocument } from "../src/lib/kontext";
import { RuntimePersistence } from "./persistence";

export type CanvasSocketMessage =
  | { type: "graph.replace"; graph: GraphDocument; expectedRevision: number }
  | { type: "node.position"; nodeId: string; position: { x: number; y: number }; expectedRevision: number }
  | { type: "graph.request" };

export function attachCanvasSync(server: Server, persistence: RuntimePersistence) {
  const sockets = new Set<WebSocket>();
  const wss = new WebSocketServer({ server, path: "/v1/canvas" });
  const broadcast = (payload: unknown) => { const frame = JSON.stringify(payload); sockets.forEach((socket) => { if (socket.readyState === socket.OPEN) socket.send(frame); }); };

  wss.on("connection", async (socket) => {
    sockets.add(socket);
    socket.send(JSON.stringify({ type: "graph.snapshot", graph: await persistence.graph() }));
    socket.on("close", () => sockets.delete(socket));
    socket.on("message", async (raw) => {
      let message: CanvasSocketMessage; try { message = JSON.parse(raw.toString()) as CanvasSocketMessage; } catch { socket.send(JSON.stringify({ type: "graph.error", message: "Invalid canvas message." })); return; }
      const current = await persistence.graph();
      if (message.type === "graph.request") { socket.send(JSON.stringify({ type: "graph.snapshot", graph: current })); return; }
      const candidate = message.type === "node.position"
        ? { ...current, nodes: current.nodes.map((node) => node.id === message.nodeId ? { ...node, position: message.position } : node) }
        : message.graph;
      const saved = await persistence.saveGraph(candidate, message.expectedRevision);
      if (!saved.ok) { socket.send(JSON.stringify({ type: "graph.conflict", graph: saved.graph })); return; }
      broadcast({ type: "graph.snapshot", graph: saved.graph });
    });
  });
  return () => wss.close();
}
