/** The open canvas as React sees it: commands, history, saves and conflicts. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Viewport, XYPosition } from "@xyflow/react";
import type { CanvasCommand, CommandResult } from "@/domain/canvas";
import { saveViewport } from "@/repo/canvas";
import { canvasBus } from "@/repo/canvas-bus";
import { db, userCtx } from "@/lib/db";
import { toast } from "@/components/ui/toast";
import { Autosave } from "./autosave";

/** After these the screen may no longer match the database. */
const CONFLICTS = ["version_conflict", "not_found"];

export function useCanvasSession(canvasId: string) {
  const bus = useMemo(() => canvasBus(db, canvasId), [canvasId]);
  const history = useSyncExternalStore(
    useCallback((onChange) => bus.subscribe(onChange), [bus]),
    () => bus.history,
  );
  const [conflict, setConflict] = useState<string | null>(null);

  const report = useCallback((result: CommandResult) => {
    if (result.ok) setConflict(null);
    else if (CONFLICTS.includes(result.error)) setConflict(result.message);
    else toast.error("O canvas não mudou", result.message);
  }, []);

  /** Positions by node, as they are stored. Dragging pins. */
  const moves = useMemo(
    () =>
      new Autosave<XYPosition>(async (items) => {
        const list = [...items].map(([nodeId, p]) => ({ nodeId, x: Math.round(p.x), y: Math.round(p.y) }));
        const commands: CanvasCommand[] = [
          { op: "move_nodes", moves: list },
          { op: "pin", nodeIds: list.map((m) => m.nodeId), pinned: true },
        ];
        try {
          report(await bus.run("Mover", commands));
        } catch (e) {
          toast.error("A posição não foi salva", e);
        }
      }),
    [bus, report],
  );

  const viewport = useMemo(
    () =>
      new Autosave<Viewport>(async (items) => {
        try {
          for (const v of items.values()) await saveViewport(userCtx(), canvasId, v);
        } catch (e) {
          toast.error("A vista do canvas não foi salva", e);
        }
      }),
    [canvasId],
  );

  /** Runs commands as one undo step. Failures are shown here; null for them. */
  const run = useCallback(
    async (label: string, commands: CanvasCommand[]) => {
      await moves.flush();
      try {
        const result = await bus.run(label, commands);
        report(result);
        return result.ok ? result : null;
      } catch (e) {
        toast.error("O canvas não mudou", e);
        return null;
      }
    },
    [bus, moves, report],
  );

  const travel = useCallback(
    async (way: "undo" | "redo") => {
      await moves.flush();
      try {
        const result = await bus[way]();
        if (result && !result.ok) {
          toast.error(way === "undo" ? "Não foi possível desfazer" : "Não foi possível refazer", result.message);
        }
      } catch (e) {
        toast.error("O canvas não mudou", e);
      }
    },
    [bus, moves],
  );

  useEffect(() => {
    const flush = () => {
      void moves.flush();
      void viewport.flush();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [moves, viewport]);

  return useMemo(
    () => ({
      bus,
      history,
      conflict,
      clearConflict: () => setConflict(null),
      run,
      moves,
      viewport,
      undo: () => travel("undo"),
      redo: () => travel("redo"),
    }),
    [bus, history, conflict, run, moves, viewport, travel],
  );
}

export type CanvasSession = ReturnType<typeof useCanvasSession>;
