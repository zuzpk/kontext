import { readFile } from "node:fs/promises";
import path from "node:path";
import type { KontextNode } from "../src/lib/kontext";

export async function executeTool(node: KontextNode, projectRoot: string): Promise<string> {
  if (node.data.tool === "fetch") {
    if (!node.data.url) throw new Error("Fetch tool requires a URL input pin value.");
    const url = new URL(node.data.url);
    if (!/^https?:$/.test(url.protocol)) throw new Error("Fetch tool accepts only HTTP(S) URLs.");
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const text = await response.text();
    return `${response.status} ${response.statusText}\n${text.slice(0, 12_000)}`;
  }
  if (node.data.tool === "read-file") {
    if (!node.data.filePath) throw new Error("Read file tool requires a file path input pin value.");
    const candidate = path.resolve(projectRoot, node.data.filePath);
    const relative = path.relative(projectRoot, candidate);
    if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Read file path must stay within this project.");
    return (await readFile(candidate, "utf8")).slice(0, 12_000);
  }
  throw new Error("Unknown tool action.");
}
