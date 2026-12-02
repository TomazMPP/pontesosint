/** Takes the canvas out of the app, through the native dialog that asks where to save. */
import { useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { loadCanvas, type CanvasData } from "@/repo/canvas";
import { db } from "@/lib/db";
import { ipc } from "@/lib/ipc";
import { nowIso } from "@/lib/utils";
import type { CanvasCommands } from "./commands";
import type { ExportFormat } from "./ExportDialog";
import { canvasToJson } from "./export";
import type { ImageFormat } from "./export-image";
import type { CanvasSession } from "./session";
import type { FlowEdge, FlowNode } from "./view";

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export function useCanvasExport(data: CanvasData, session: CanvasSession, commands: CanvasCommands) {
  const rf = useReactFlow<FlowNode, FlowEdge>();
  const [exporting, setExporting] = useState(false);
  const { id, name } = data.canvas;

  const json = async () => {
    await session.moves.flush();
    const saved = await loadCanvas(db, id);
    if (!saved) throw new Error("O canvas não está mais na base.");
    return new TextEncoder().encode(canvasToJson(saved, nowIso()));
  };

  const image = async (format: ImageFormat) => {
    const { canvasImage } = await import("./export-image");
    commands.clearSelection();
    setExporting(true);
    try {
      // The whole cards have to be on the screen before they are copied.
      await nextFrame();
      await nextFrame();
      return await canvasImage(format, rf.getNodesBounds(rf.getNodes().filter((n) => !n.hidden)));
    } finally {
      setExporting(false);
    }
  };

  /** False when the person closes the native dialog. */
  const exportAs = async (format: ExportFormat) =>
    ipc.exportSave(name, format, format === "json" ? await json() : await image(format));

  return { exporting, exportAs };
}
