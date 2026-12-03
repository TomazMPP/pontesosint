/**
 * Takes the canvas out of the app, through the native dialog that asks where
 * to save, or into the graph section of a draft report.
 */
import { useState } from "react";
import { useReactFlow, type Rect } from "@xyflow/react";
import { loadCanvas, type CanvasData } from "@/repo/canvas";
import { insertGraphImage } from "@/repo/reports";
import { db, userCtx } from "@/lib/db";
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

  const capture = async <T>(make: (bounds: Rect) => Promise<T>): Promise<T> => {
    commands.clearSelection();
    setExporting(true);
    try {
      // The whole cards have to be on the screen before they are copied.
      await nextFrame();
      await nextFrame();
      return await make(rf.getNodesBounds(rf.getNodes().filter((n) => !n.hidden)));
    } finally {
      setExporting(false);
    }
  };

  const image = async (format: ImageFormat) => {
    const { canvasImage } = await import("./export-image");
    return capture((bounds) => canvasImage(format, bounds));
  };

  /** False when the person closes the native dialog. */
  const exportAs = async (format: ExportFormat) =>
    ipc.exportSave(name, format, format === "json" ? await json() : await image(format));

  /**
   * Puts a PNG of the canvas at the end of the graph section of a draft. The
   * PNG goes to the vault first: the report keeps only its SHA-256.
   */
  const insertInReport = async (reportId: string, caption: string) => {
    const { reportPicture } = await import("./export-image");
    const { bytes, viewport } = await capture(reportPicture);
    const { sha256 } = await ipc.putBytes(bytes);
    await insertGraphImage(userCtx(), reportId, { canvasId: id, viewport, assetSha256: sha256, caption });
  };

  return { exporting, exportAs, insertInReport };
}
