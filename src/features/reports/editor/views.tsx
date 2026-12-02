/** How the report's own nodes look inside the editor. */
import type { ReactNode } from "react";
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { Check, Clock, IdCard, Image, Pencil, Scale, Sparkles, Table2, Trash2, X, type LucideIcon } from "lucide-react";
import { useUi } from "@/app/store";
import { OriginBadge, ReviewBadge, StatusMark } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { STATUS_LABEL } from "@/domain/model";
import { CONFIDENCE_LABEL, LIKELIHOOD, type CitationNode, type Confidence, type Likelihood } from "@/domain/report/doc";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { statementView } from "@/repo/report-resolve";
import { IRBlocks, VaultImage } from "../IRView";
import { useReportView, type DialogKind } from "./context";
import type { NodeViews } from "./extensions";
import { acceptSuggestion, rejectSuggestion } from "./suggestions";

function useEdit({ node, updateAttributes }: ReactNodeViewProps) {
  const { openDialog } = useReportView();
  return () => openDialog({ kind: node.type.name as DialogKind, attrs: node.attrs, apply: updateAttributes });
}

function openEvidence(id: string) {
  const ui = useUi.getState();
  ui.select({ kind: "evidence", id });
  ui.setRightPanel("inspector");
}

// ------------------------------------------------------------------ citation

function CitationView(props: ReactNodeViewProps) {
  const { preview } = useReportView();
  const edit = useEdit(props);
  const { evidenceId, statement, locator } = props.node.attrs as CitationNode["attrs"];
  const evidence = preview?.data.evidence.get(evidenceId);
  const n = preview?.numbers.get(evidenceId);
  const view = preview && statement ? statementView(preview.data, statement) : null;
  const broken = preview !== undefined && (!evidence || evidence.deleted_at !== null);
  const source = evidence?.source_domain ?? evidence?.source_name ?? "fonte não informada";

  const select = () => {
    const pos = props.getPos();
    if (pos !== undefined) props.editor.commands.setNodeSelection(pos);
    openEvidence(evidenceId);
  };
  const label = `${n ? `E-${n}` : "E-?"}${locator ? `, ${locator}` : ""}`;

  return (
    <NodeViewWrapper as="span" className="inline">
      <Tip
        className="max-w-80 flex-col items-start gap-0.5"
        content={
          evidence ? (
            <>
              <span>{evidence.title}</span>
              <span className="opacity-70">
                {source}, coletada em {formatDate(evidence.collected_at)}
                {evidence.deleted_at && ", excluída"}
              </span>
              {view && (
                <span className="opacity-70">
                  {view.text}
                  {view.status && ` (${STATUS_LABEL[view.status]})`}
                </span>
              )}
            </>
          ) : (
            "Evidência não encontrada"
          )
        }
      >
        <button
          type="button"
          contentEditable={false}
          aria-label={`Citação ${label}${evidence ? `: ${evidence.title}` : ""}`}
          onClick={select}
          onDoubleClick={edit}
          className={cn(
            "tabular mx-0.5 inline-flex items-center gap-1 rounded-sm bg-accent px-1 align-baseline text-xs text-muted-foreground outline-none select-none",
            "hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
            props.selected && "shadow-[inset_0_0_0_1px_var(--ring)]",
            broken && "text-destructive line-through",
          )}
        >
          {label}
          {view?.status && <StatusMark status={view.status} className="size-2.5" />}
        </button>
      </Tip>
    </NodeViewWrapper>
  );
}

// ------------------------------------------------------------------ blocks

interface FrameProps {
  props: ReactNodeViewProps;
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}

function Frame({ props, icon: Icon, label, children }: FrameProps) {
  const edit = useEdit(props);
  return (
    <NodeViewWrapper className={cn("report-block", props.selected && "report-block-selected")}>
      <div
        contentEditable={false}
        data-drag-handle=""
        className="flex h-7 items-center gap-1.5 text-2xs text-muted-foreground select-none"
      >
        <Icon className="size-3" />
        <span className="flex-1">{label}</span>
        <Tip content="Editar" shortcut="Ctrl Enter">
          <Button size="icon-sm" variant="ghost" aria-label={`Editar ${label.toLowerCase()}`} onClick={edit}>
            <Pencil />
          </Button>
        </Tip>
        <Tip content="Remover">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Remover ${label.toLowerCase()}`}
            onClick={() => props.deleteNode()}
          >
            <Trash2 />
          </Button>
        </Tip>
      </div>
      {children}
    </NodeViewWrapper>
  );
}

function resolved(icon: LucideIcon, label: string) {
  return function ResolvedView(props: ReactNodeViewProps) {
    const { preview } = useReportView();
    const blocks = preview?.shown.get(props.node.attrs.id as string);
    return (
      <Frame props={props} icon={icon} label={label}>
        <div contentEditable={false} className="text-sm">
          {blocks?.length ? (
            <IRBlocks blocks={blocks} />
          ) : (
            <p className="text-xs text-muted-foreground">{blocks ? "Nada a mostrar." : "Carregando"}</p>
          )}
        </div>
      </Frame>
    );
  };
}

function GraphImageView(props: ReactNodeViewProps) {
  const caption = props.node.attrs.caption as string;
  return (
    <Frame props={props} icon={Image} label="Imagem do grafo">
      <figure contentEditable={false} className="flex flex-col gap-1.5">
        <VaultImage sha256={props.node.attrs.assetSha256 as string} alt={caption || "Grafo da investigação"} />
        {caption && <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>}
      </figure>
    </Frame>
  );
}

function KeyJudgmentView(props: ReactNodeViewProps) {
  const { preview } = useReportView();
  const basis = props.node.attrs.basis as string[];
  return (
    <Frame props={props} icon={Scale} label="Julgamento-chave">
      <p contentEditable={false} className="text-sm text-muted-foreground">
        {LIKELIHOOD[props.node.attrs.likelihood as Likelihood].lead}
      </p>
      <NodeViewContent className="report-judgment" />
      <p contentEditable={false} className="text-sm text-muted-foreground">
        Confiança: {CONFIDENCE_LABEL[props.node.attrs.confidence as Confidence]}. Base:{" "}
        {basis.length === 0 ? "nenhuma" : basis.map((id) => `E-${preview?.numbers.get(id) ?? "?"}`).join(", ")}
      </p>
    </Frame>
  );
}

// ------------------------------------------------------------------ suggestion

function SuggestionView({ node, editor, getPos }: ReactNodeViewProps) {
  const { runId, createdAt, tainted } = node.attrs as { runId: string; createdAt: string; tainted: boolean };
  const decide = (decision: typeof acceptSuggestion) => {
    const pos = getPos();
    const tr = pos === undefined ? null : decision(editor.state, pos);
    if (tr) editor.view.dispatch(tr);
    editor.commands.focus();
  };
  return (
    <NodeViewWrapper className="report-suggestion">
      <div contentEditable={false} className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground select-none">
        <Sparkles className="size-3" />
        <span>Sugestão do agente</span>
        <span title={runId}>run {runId.slice(-6)}</span>
        <time dateTime={createdAt}>{formatDateTime(createdAt)}</time>
        <OriginBadge origin="agent" />
        <ReviewBadge state="pending" />
        {tainted && <Badge variant="warning">Leu conteúdo externo</Badge>}
        <span className="ml-auto flex gap-1">
          <Button size="xs" onClick={() => decide(acceptSuggestion)}>
            <Check /> Aceitar
          </Button>
          <Button size="xs" variant="ghost" onClick={() => decide(rejectSuggestion)}>
            <X /> Rejeitar
          </Button>
        </span>
      </div>
      <NodeViewContent />
    </NodeViewWrapper>
  );
}

export const VIEWS: NodeViews = {
  citation: CitationView,
  entityCard: resolved(IdCard, "Cartão de entidade"),
  timeline: resolved(Clock, "Linha do tempo"),
  evidenceTable: resolved(Table2, "Tabela de evidências"),
  graphImage: GraphImageView,
  keyJudgment: KeyJudgmentView,
  suggestion: SuggestionView,
};
