/** One open canvas (docs/canvas.md). */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ReactFlowProvider } from "@xyflow/react";
import { Plus, Waypoints } from "lucide-react";
import { queryClient, useAction, useDb } from "@/app/query";
import { CANVAS_TABLES, loadCanvas, restoreCanvas, type CanvasData } from "@/repo/canvas";
import { userCtx } from "@/lib/db";
import { Page } from "@/components/domain/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { AgentBar, useAgentLayer } from "./AgentBar";
import { CanvasDialogs } from "./CanvasDialogs";
import { CanvasList } from "./CanvasList";
import { CanvasSurface } from "./CanvasSurface";
import { CanvasToolbar, type CanvasMode } from "./CanvasToolbar";
import { focusCanvas, useCanvasCommands, type CanvasDialog } from "./commands";
import { ExportingContext } from "./context";
import { useCanvasSession } from "./session";
import { useCanvasExport } from "./use-canvas-export";

export function CanvasPage() {
  const { id = "" } = useParams();
  const { data, error, refetch } = useDb(["canvas", id], (db) => loadCanvas(db, id), CANVAS_TABLES);
  if (data && !data.canvas.deleted_at) {
    return (
      <ReactFlowProvider key={id}>
        <CanvasScreen data={data} />
      </ReactFlowProvider>
    );
  }
  return (
    <Page>
      {data ? (
        <DeletedCanvas id={id} name={data.canvas.name} />
      ) : data === null ? (
        <EmptyState
          icon={<Waypoints />}
          title="Canvas não encontrado"
          description="Ele não existe nesta base."
          action={<Link to="/canvas" className={buttonVariants()}>Ver os canvases</Link>}
        />
      ) : error ? (
        <EmptyState
          icon={<Waypoints />}
          title="Não foi possível ler o canvas"
          description={`Nada foi alterado. ${error.message}`}
          action={<Button onClick={() => void refetch()}>Tentar de novo</Button>}
        />
      ) : (
        <Spinner className="mx-6 my-4" />
      )}
    </Page>
  );
}

function DeletedCanvas({ id, name }: { id: string; name: string }) {
  const restore = useAction(() => restoreCanvas(userCtx(), id), {
    success: "Canvas restaurado",
    error: "O canvas não foi restaurado",
  });
  return (
    <EmptyState
      icon={<Waypoints />}
      title="Canvas excluído"
      description={`“${name}” continua na base, com os itens e as posições.`}
      action={
        <Button disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
          Restaurar
        </Button>
      }
    />
  );
}

function CanvasScreen({ data }: { data: CanvasData }) {
  const { id } = data.canvas;
  const [mode, setMode] = useState<CanvasMode>("canvas");
  const [dialog, setDialog] = useState<CanvasDialog | null>(null);
  const [reloads, setReloads] = useState(0);
  const session = useCanvasSession(id);
  const commands = useCanvasCommands(session, data, setDialog);
  const agent = useAgentLayer(session, commands);
  const { exporting, exportAs, insertInReport } = useCanvasExport(data, session, commands);

  // The keys of the canvas need the focus inside it.
  useEffect(() => {
    if (!dialog && document.activeElement === document.body) focusCanvas();
  }, [dialog]);

  const changeMode = (next: CanvasMode) => {
    // The surface that comes back starts from what is saved.
    void session.moves.flush();
    void session.viewport.flush();
    setMode(next);
  };

  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: ["canvas", id] });
    session.clearConflict();
    setReloads((n) => n + 1);
  };

  const empty = (
    <EmptyState
      icon={<Waypoints />}
      title="Canvas vazio"
      description="Aqui ficam as entidades, evidências e notas que você quer ver juntas, e as relações entre elas."
      action={
        <Button variant="default" onClick={() => setDialog({ kind: "add" })}>
          <Plus />
          Adicionar da base
        </Button>
      }
    />
  );

  return (
    <Page>
      <CanvasToolbar
        data={data}
        session={session}
        commands={commands}
        mode={mode}
        onModeChange={changeMode}
        open={setDialog}
      />
      {session.conflict && <ConflictBar message={session.conflict} onReload={() => void reload()} />}
      {agent.proposal && <AgentBar proposal={agent.proposal} data={data} session={session} onKeep={agent.keep} />}
      {mode === "list" ? (
        <CanvasList data={data} commands={commands} empty={empty} />
      ) : (
        <div className="min-h-0 flex-1">
          <ExportingContext.Provider value={exporting}>
            <CanvasSurface
              key={reloads}
              data={data}
              marks={agent.marks}
              session={session}
              commands={commands}
              open={setDialog}
              empty={empty}
            />
          </ExportingContext.Provider>
        </div>
      )}
      {dialog && (
        <CanvasDialogs
          dialog={dialog}
          data={data}
          commands={commands}
          noImage={noImage(data, mode, dialog)}
          onExport={exportAs}
          onInsert={insertInReport}
          open={setDialog}
        />
      )}
    </Page>
  );
}

function noImage(data: CanvasData, mode: CanvasMode, dialog: CanvasDialog): string | null {
  const report = dialog.kind === "report";
  if (data.nodes.length === 0) return `O canvas está vazio: não há imagem para ${report ? "inserir" : "exportar"}.`;
  if (mode === "canvas") return null;
  return report
    ? "A imagem sai da vista Canvas. Troque a vista para inserir no relatório."
    : "PNG e SVG saem da vista Canvas. Troque a vista para exportar a imagem.";
}

function ConflictBar({ message, onReload }: { message: string; onReload: () => void }) {
  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-sunken px-4 py-2 text-sm"
    >
      <p className="min-w-0 flex-1 basis-48 break-words">
        <span className="font-medium">A última ação não foi salva.</span>{" "}
        <span className="text-muted-foreground">{message}</span>
      </p>
      <Button onClick={onReload}>Recarregar</Button>
    </div>
  );
}
