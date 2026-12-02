/** The canvas as two tables, with the same filters, for who does not use the graph. */
import { useMemo, type ReactNode } from "react";
import { filteredOut } from "@/domain/canvas";
import { relationLabel, STATUS_LABEL, type Relation } from "@/domain/model";
import type { CanvasData, CanvasNodeView } from "@/repo/canvas";
import { formatDate } from "@/lib/utils";
import { useUi } from "@/app/store";
import { DataTable, type Column } from "@/components/domain/data-table";
import { PageBody } from "@/components/domain/page";
import { ConfidenceMeter, OriginBadge, ReviewBadge, StatusBadge } from "@/components/domain/status";
import { SectionHeader } from "@/components/ui/misc";
import type { CanvasCommands } from "./commands";
import { entityNames, isDeleted, nodeKindLabel, nodeTitle } from "./view";

const DIM = "[&>td]:opacity-40";

export function CanvasList({
  data,
  commands,
  empty,
}: {
  data: CanvasData;
  commands: CanvasCommands;
  /** Shown while there is nothing on the canvas. */
  empty: ReactNode;
}) {
  const selection = useUi((s) => s.selection);
  const select = useUi((s) => s.select);
  const out = useMemo(() => filteredOut(data, data.filters), [data]);
  const nodeColumns = useMemo(() => columnsOfNodes(data), [data]);
  const relationColumns = useMemo(() => columnsOfRelations(entityNames(data)), [data]);

  if (data.nodes.length === 0) return <PageBody>{empty}</PageBody>;

  const hide = data.filters.mode === "hide";
  const nodes = hide ? data.nodes.filter((n) => !out.nodeIds.has(n.id)) : data.nodes;
  const relations = hide ? data.relations.filter((r) => !out.relationIds.has(r.id)) : data.relations;
  const selectRelation = (r: Relation) => select({ kind: "relation", id: r.id });

  return (
    <PageBody className="@container">
      <SectionHeader className="px-6" title="Itens" count={nodes.length} />
      <DataTable
        aria-label="Itens do canvas"
        rows={nodes}
        columns={nodeColumns}
        rowKey={(n) => n.id}
        onSelect={commands.inspect}
        onOpen={commands.openProfile}
        selectedKey={selection && nodes.find((n) => n.ref_id === selection.id)?.id}
        rowClassName={(n) => (out.nodeIds.has(n.id) ? DIM : undefined)}
        empty={<Nothing>Os filtros escondem todos os itens deste canvas.</Nothing>}
      />
      <SectionHeader className="mt-6 px-6" title="Relações" count={relations.length} />
      <DataTable
        aria-label="Relações do canvas"
        rows={relations}
        columns={relationColumns}
        rowKey={(r) => r.id}
        onSelect={selectRelation}
        onOpen={selectRelation}
        selectedKey={selection?.kind === "relation" ? selection.id : null}
        rowClassName={(r) => (out.relationIds.has(r.id) ? DIM : undefined)}
        empty={<Nothing>Nenhuma relação entre os itens à vista.</Nothing>}
      />
    </PageBody>
  );
}

function Nothing({ children }: { children: ReactNode }) {
  return <p className="px-6 py-3 text-sm text-muted-foreground">{children}</p>;
}

/** Narrow windows keep what identifies the row; the rest is in Detalhes. */
const WIDE = "@max-3xl:hidden";
const NAME = "max-w-0 font-medium";

type Reviewed = Pick<Relation, "origin" | "review_state">;

const reviewOf = (r: Reviewed | null) => r && <ReviewBadge state={r.review_state} />;
const originOf = (r: Reviewed | null) => r && (r.origin === "user" ? "Você" : <OriginBadge origin={r.origin} />);

function columnsOfNodes(data: CanvasData): Column<CanvasNodeView>[] {
  const titles = new Map(data.nodes.map((n) => [n.id, nodeTitle(n)]));
  const group = (n: CanvasNodeView) => (n.parent_id ? (titles.get(n.parent_id) ?? "") : "");
  const record = (n: CanvasNodeView) => n.entity ?? n.note;
  const state = (n: CanvasNodeView) =>
    [isDeleted(n) && "Excluído da base", n.pinned && "Fixado", n.collapsed && "Recolhido"].filter(Boolean).join(", ");
  return [
    { id: "title", header: "Nome", cell: nodeTitle, sort: nodeTitle, className: `w-full ${NAME}` },
    { id: "kind", header: "Tipo", cell: nodeKindLabel, sort: nodeKindLabel },
    { id: "group", header: "Grupo", cell: group, sort: group, width: "160px", className: WIDE },
    {
      id: "review",
      header: "Revisão",
      cell: (n) => reviewOf(record(n)),
      sort: (n) => record(n)?.review_state,
    },
    {
      id: "origin",
      header: "Origem",
      cell: (n) => originOf(record(n)),
      sort: (n) => record(n)?.origin,
      className: WIDE,
    },
    { id: "state", header: "Estado", cell: state, sort: state, className: WIDE },
  ];
}

function columnsOfRelations(nameOf: (entityId: string) => string): Column<Relation>[] {
  const from = (r: Relation) => nameOf(r.source_id);
  const to = (r: Relation) => nameOf(r.target_id);
  const type = (r: Relation) => relationLabel(r.type);
  return [
    { id: "from", header: "De", cell: from, sort: from, className: `w-1/3 ${NAME}` },
    { id: "type", header: "Relação", cell: type, sort: type, className: "w-1/3 max-w-0" },
    { id: "to", header: "Para", cell: to, sort: to, className: `w-1/3 ${NAME}` },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} />, sort: (r) => STATUS_LABEL[r.status] },
    {
      id: "confidence",
      header: "Confiança",
      cell: (r) => <ConfidenceMeter value={r.confidence} />,
      sort: (r) => r.confidence,
      className: WIDE,
    },
    { id: "review", header: "Revisão", cell: reviewOf, sort: (r) => r.review_state, className: WIDE },
    { id: "origin", header: "Origem", cell: originOf, sort: (r) => r.origin, className: WIDE },
    { id: "date", header: "Data", cell: (r) => formatDate(r.created_at), sort: (r) => r.created_at, align: "right", className: WIDE },
  ];
}
