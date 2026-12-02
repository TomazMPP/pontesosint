/** Context menu of the canvas: a node or several, a line, or the background. */
import type { XYPosition } from "@xyflow/react";
import { ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from "@/components/ui/menu";
import { canvasRoot, type CanvasCommands, type CanvasDialog } from "./commands";
import { isDeleted, type FlowEdge } from "./view";

export type MenuTarget =
  | { kind: "pane"; client: XYPosition }
  | { kind: "nodes"; ids: string[] }
  | { kind: "edge"; edge: FlowEdge; client: XYPosition };

interface MenuProps<K extends MenuTarget["kind"]> {
  target: Extract<MenuTarget, { kind: K }>;
  commands: CanvasCommands;
  open: (dialog: CanvasDialog) => void;
}

export function CanvasMenu({ target, ...props }: Omit<MenuProps<"pane">, "target"> & { target: MenuTarget }) {
  return (
    <ContextMenuContent finalFocus={canvasRoot}>
      {target.kind === "nodes" ? (
        <NodeItems target={target} {...props} />
      ) : target.kind === "edge" && target.edge.type === "relation" ? (
        <EdgeItems target={target} {...props} />
      ) : (
        <PaneItems target={{ kind: "pane", client: target.client }} {...props} />
      )}
    </ContextMenuContent>
  );
}

function NodeItems({ target, commands }: MenuProps<"nodes">) {
  const { ids } = target;
  const views = ids.flatMap((id) => commands.viewOf(id) ?? []);
  const one = views.length === 1 ? views[0] : undefined;
  const pinned = views.every((v) => v.pinned);
  const grouped = views.some((v) => v.kind === "group" || v.parent_id);
  const canGroup = views.some((v) => v.kind !== "group");
  const opens = one && (one.kind === "entity" || one.kind === "evidence");
  return (
    <>
      {opens && (
        <ContextMenuItem onClick={() => commands.openProfile(one)} shortcut="Enter">
          {one.kind === "entity" ? "Abrir perfil" : "Abrir evidência"}
        </ContextMenuItem>
      )}
      {one?.entity && !isDeleted(one) && (
        <ContextMenuItem onClick={() => void commands.expand(one.id)} shortcut="E">
          Expandir
        </ContextMenuItem>
      )}
      {one?.kind === "entity" && isDeleted(one) && one.ref_id && (
        <ContextMenuItem onClick={() => commands.restore(one.ref_id!)}>Restaurar a entidade</ContextMenuItem>
      )}
      {one?.kind === "group" && (
        <ContextMenuItem onClick={() => commands.collapse(one.id, !one.collapsed)}>
          {one.collapsed ? "Expandir grupo" : "Recolher grupo"}
        </ContextMenuItem>
      )}
      <ContextMenuItem onClick={() => commands.togglePin(ids)} shortcut="P">
        {pinned ? "Soltar" : "Fixar"}
      </ContextMenuItem>
      {views.length > 1 && <ContextMenuItem onClick={() => commands.layout("stress", ids)}>Arrumar a seleção</ContextMenuItem>}
      <ContextMenuSeparator />
      {canGroup && (
        <ContextMenuItem onClick={() => commands.startGroup(ids)} shortcut="Ctrl+G">
          Agrupar
        </ContextMenuItem>
      )}
      {grouped && (
        <ContextMenuItem onClick={() => commands.ungroup(ids)} shortcut="Ctrl+Shift+G">
          Desagrupar
        </ContextMenuItem>
      )}
      <ContextMenuItem onClick={() => commands.remove(ids)} shortcut="Del">
        Remover do canvas
      </ContextMenuItem>
    </>
  );
}

function EdgeItems({ target, commands, open }: MenuProps<"edge">) {
  const { edge, client } = target;
  const relations = edge.type === "relation" ? (edge.data?.relations ?? []) : [];
  return (
    <>
      <ContextMenuItem onClick={() => commands.openEdge(edge, client)}>
        {relations.length > 1 ? "Ver relações" : "Ver detalhes"}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => commands.hideRelations(relations.map((r) => r.id), true)} shortcut="Del">
        Esconder do canvas
      </ContextMenuItem>
      {relations.length === 1 && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem destructive onClick={() => open({ kind: "retract", relationId: relations[0].id })}>
            Retratar relação…
          </ContextMenuItem>
        </>
      )}
    </>
  );
}

function PaneItems({ target, commands, open }: MenuProps<"pane">) {
  const at = commands.toCanvas(target.client);
  return (
    <>
      <ContextMenuItem onClick={() => open({ kind: "add", at })}>Adicionar da base…</ContextMenuItem>
      <ContextMenuItem onClick={() => open({ kind: "new-entity", at })}>Criar entidade…</ContextMenuItem>
      <ContextMenuItem onClick={() => open({ kind: "text", at })}>Adicionar texto…</ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => commands.selectAll()} shortcut="Ctrl+A">
        Selecionar tudo
      </ContextMenuItem>
      <ContextMenuItem onClick={() => commands.layout("stress")} shortcut="L">
        Arrumar
      </ContextMenuItem>
      <ContextMenuItem onClick={() => commands.fit()} shortcut="Shift+1">
        Enquadrar tudo
      </ContextMenuItem>
    </>
  );
}
