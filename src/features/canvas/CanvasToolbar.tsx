/** The bar above the canvas. It wraps on narrow windows. */
import { Download, LayoutGrid, Plus, Redo2, Undo2 } from "lucide-react";
import type { LayoutAlgorithm } from "@/domain/canvas";
import type { CanvasData } from "@/repo/canvas";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Badge } from "@/components/ui/misc";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { Tip } from "@/components/ui/tooltip";
import { CanvasPicker } from "./CanvasPicker";
import { CanvasSearch } from "./CanvasSearch";
import { canvasRoot, type CanvasCommands, type CanvasDialog } from "./commands";
import { FiltersPopover } from "./FiltersPopover";
import type { CanvasSession } from "./session";

export type CanvasMode = "canvas" | "list";

interface ToolbarProps {
  data: CanvasData;
  session: CanvasSession;
  commands: CanvasCommands;
  mode: CanvasMode;
  onModeChange: (mode: CanvasMode) => void;
  open: (dialog: CanvasDialog) => void;
}

export function CanvasToolbar({ data, session, commands, mode, onModeChange, open }: ToolbarProps) {
  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-1 border-b border-border px-3 py-1.5">
      <h1 className="sr-only">Canvas {data.canvas.name}</h1>
      <CanvasPicker canvas={data.canvas} session={session} />
      <Tabs value={mode} onValueChange={(v) => onModeChange(v as CanvasMode)} className="mr-auto">
        <SegmentedList aria-label="Vista">
          <SegmentedTab value="canvas">Canvas</SegmentedTab>
          <SegmentedTab value="list">Lista</SegmentedTab>
        </SegmentedList>
      </Tabs>
      <History session={session} />
      {mode === "canvas" && <CanvasSearch data={data} commands={commands} />}
      <AddMenu mode={mode} commands={commands} open={open} />
      {mode === "canvas" && <LayoutMenu commands={commands} />}
      <FiltersPopover data={data} commands={commands} />
      <ExportMenu open={open} />
    </header>
  );
}

/** Says what the next step is, and whose it was when it is the agent's. */
function History({ session }: { session: CanvasSession }) {
  const { undo, redo } = session.history;
  const agent = undo?.startsWith("Agente: ");
  return (
    <>
      <Tip content={undo ? `Desfazer: ${undo}` : "Nada para desfazer"} shortcut="Ctrl+Z">
        <Button
          size={agent ? "sm" : "icon"}
          variant="ghost"
          aria-label={undo ? `Desfazer: ${undo}` : "Desfazer"}
          disabled={!undo}
          onClick={() => void session.undo()}
        >
          <Undo2 />
          {agent && <Badge variant="outline">Agente</Badge>}
        </Button>
      </Tip>
      <Tip content={redo ? `Refazer: ${redo}` : "Nada para refazer"} shortcut="Ctrl+Shift+Z">
        <Button
          size="icon"
          variant="ghost"
          aria-label={redo ? `Refazer: ${redo}` : "Refazer"}
          disabled={!redo}
          onClick={() => void session.redo()}
        >
          <Redo2 />
        </Button>
      </Tip>
    </>
  );
}

function AddMenu({ mode, commands, open }: Pick<ToolbarProps, "mode" | "commands" | "open">) {
  const addText = () => {
    const box = canvasRoot()?.getBoundingClientRect();
    if (!box) return;
    open({ kind: "text", at: commands.toCanvas({ x: box.x + box.width / 2, y: box.y + box.height / 2 }) });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" />}>
        <Plus />
        Adicionar
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => open({ kind: "add" })}>Adicionar da base…</DropdownMenuItem>
        <DropdownMenuItem onClick={() => open({ kind: "new-entity" })}>Criar entidade…</DropdownMenuItem>
        {mode === "canvas" && <DropdownMenuItem onClick={addText}>Adicionar texto…</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A file goes out of the app; a picture goes into a report of the investigation. */
function ExportMenu({ open }: Pick<ToolbarProps, "open">) {
  return (
    <DropdownMenu>
      <Tip content="Exportar">
        <DropdownMenuTrigger
          render={
            <Button size="icon" variant="ghost" aria-label="Exportar">
              <Download />
            </Button>
          }
        />
      </Tip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => open({ kind: "export" })}>Exportar arquivo…</DropdownMenuItem>
        <DropdownMenuItem onClick={() => open({ kind: "report" })}>Inserir em relatório…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const LAYOUTS: { algorithm: LayoutAlgorithm; label: string; shortcut?: string }[] = [
  { algorithm: "stress", label: "Rede", shortcut: "L" },
  { algorithm: "radial", label: "Radial a partir da seleção" },
  { algorithm: "layered", label: "Em camadas" },
  { algorithm: "disco", label: "Grupos separados" },
];

function LayoutMenu({ commands }: { commands: CanvasCommands }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" />}>
        <LayoutGrid />
        Arrumar
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" finalFocus={canvasRoot}>
        {LAYOUTS.map((l) => (
          <DropdownMenuItem key={l.algorithm} shortcut={l.shortcut} onClick={() => commands.layout(l.algorithm)}>
            {l.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={commands.layoutFresh}>Arrumar novos</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
