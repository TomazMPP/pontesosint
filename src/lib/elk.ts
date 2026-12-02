/**
 * ELK behind one function. In the app it runs in a Web Worker, loaded the
 * first time somebody asks for a layout; in node (the tests) the same engine
 * runs in the calling thread, and the bundler drops that branch.
 */
import type { ELK } from "elkjs/lib/elk-api";
import workerUrl from "elkjs/lib/elk-worker.min.js?url";
import type { LayoutRunner } from "@/domain/canvas-layout";

let engine: Promise<ELK> | null = null;

async function start(): Promise<ELK> {
  if (import.meta.env.SSR) {
    const { default: Elk } = await import("elkjs/lib/elk.bundled.js");
    return new Elk();
  }
  const { default: Elk } = await import("elkjs/lib/elk-api.js");
  return new Elk({ workerFactory: () => new Worker(workerUrl) });
}

export const elkLayout: LayoutRunner = async (graph) => {
  engine ??= start();
  return (await engine).layout(graph);
};
