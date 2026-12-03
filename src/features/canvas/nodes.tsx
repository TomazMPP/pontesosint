/**
 * Nodes of the canvas. All of them are memoized, and `nodeTypes` never changes:
 * while something is dragged, only that renders again. Three levels of detail
 * by zoom: the whole card, a chip and a dot.
 */
import { memo, useContext, useEffect, useState, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { Handle, NodeResizeControl, Position, type NodeProps, type NodeTypes } from "@xyflow/react";
import { ChevronDown, ChevronRight, FileText, Pin, StickyNote, Type, type LucideIcon } from "lucide-react";
import { EVIDENCE_KIND_LABEL, HYPOTHESIS_STATE_LABEL } from "@/domain/model";
import type { CanvasNodeView, EvidenceCard } from "@/repo/canvas";
import { blobUrl } from "@/lib/ipc";
import { cn, formatDate, shortHash } from "@/lib/utils";
import { Badge } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { ENTITY_ICON } from "@/components/domain/entity-icon";
import { OriginBadge, ReviewBadge } from "@/components/domain/status";
import { ExportingContext, useLod, useNodeActions } from "./context";
import { DOT_RADIUS } from "./geometry";
import { colorVar, isDeleted, isPending, nodeColor, nodeKindLabel, nodeTitle, nodeTitleParts, type FlowNode } from "./view";

type Props = NodeProps<FlowNode>;

const iconOf = (n: CanvasNodeView): LucideIcon =>
  n.entity ? ENTITY_ICON[n.entity.type] : n.evidence ? FileText : n.note ? StickyNote : Type;

/** With the loose connection mode one handle is both ends of every line. */
const Ends = memo(function Ends() {
  return <Handle type="source" position={Position.Bottom} />;
});

/**
 * The colour of the node, the state of the selection and the faded states.
 * Pending and deleted fade the frame only (canvas.css): their text and buttons
 * keep full contrast.
 */
function Shell({ data, className, children }: { data: Props["data"]; className?: string; children: ReactNode }) {
  const faded = !data.dim && (isDeleted(data.view) || isPending(data.view));
  return (
    <div
      data-faded={faded || undefined}
      className={cn("relative size-full", data.dim && "opacity-20", className)}
      style={{ "--node": colorVar(nodeColor(data.view)) } as CSSProperties}
    >
      {children}
    </div>
  );
}

const surface = (selected: boolean | undefined, mark: boolean) =>
  cn(
    "canvas-card size-full overflow-hidden rounded-lg bg-card",
    selected ? "shadow-[0_0_0_2px_var(--foreground)]" : "shadow-e1",
    mark && "outline-2 outline-offset-4 outline-foreground/50",
  );

function Dot({ selected, mark }: { selected?: boolean; mark: boolean }) {
  return (
    <div className="flex size-full items-center justify-center">
      <span
        className={cn(
          "canvas-dot rounded-full bg-(--node)",
          selected && "outline-4 outline-offset-4 outline-foreground",
          !selected && mark && "outline-4 outline-offset-4 outline-foreground/50",
        )}
        style={{ width: DOT_RADIUS * 2, height: DOT_RADIUS * 2 }}
      />
    </div>
  );
}

/**
 * The name of a node: a long name is cut short before the platform of an
 * account is. A platform outside the known list can be long, so it keeps at
 * most three quarters of the line and the name stays in sight.
 */
function Title({ view, className }: { view: CanvasNodeView; className: string }) {
  const [name, platform] = nodeTitleParts(view);
  return (
    <p className={cn("flex min-w-0 gap-1", className)}>
      <span className="truncate">{name}</span>
      {platform && <span className="max-w-[75%] shrink-0 truncate">{platform}</span>}
    </p>
  );
}

function Chip({ view, selected, mark }: { view: CanvasNodeView; selected?: boolean; mark: boolean }) {
  const Icon = iconOf(view);
  return (
    <div className={cn(surface(selected, mark), "flex items-center gap-2 border-l-4 border-(--node) px-3")}>
      <Icon aria-hidden className="size-5 shrink-0 text-(--node)" />
      <Title view={view} className="text-lg font-medium" />
    </div>
  );
}

/** Origin and review hang below the card, so they never push its text. */
function Badges({ view, children }: { view: CanvasNodeView; children?: ReactNode }) {
  const card = view.entity ?? view.evidence ?? view.note;
  const review = (view.entity ?? view.note)?.review_state;
  const byAgent = view.added_by.startsWith("agent:") && card?.origin !== "agent";
  return (
    <div className="absolute top-full left-0 flex items-center gap-1 pt-1 empty:hidden [&>span]:bg-card">
      {review && <ReviewBadge state={review} />}
      {card && <OriginBadge origin={card.origin} />}
      {byAgent && <Badge variant="outline">Agente</Badge>}
      {children}
    </div>
  );
}

/** Buttons inside a card do not drag, pan nor select it. */
function CardButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="nodrag nopan tabular inline-flex h-5 shrink-0 items-center rounded-sm bg-accent px-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {children}
    </button>
  );
}

function PinMark({ view }: { view: CanvasNodeView }) {
  return view.pinned ? <Pin aria-hidden className="size-3 shrink-0 text-faint-foreground" /> : null;
}

// ------------------------------------------------------------------ cards

const EntityNode = memo(function EntityNode({ id, data, selected }: Props) {
  const lod = useLod();
  const { view } = data;
  return (
    <Shell data={data}>
      <Ends />
      {lod === "dot" && <Dot selected={selected} mark={data.mark} />}
      {lod === "chip" && <Chip view={view} selected={selected} mark={data.mark} />}
      {lod === "full" && <EntityCardView id={id} data={data} selected={selected} />}
    </Shell>
  );
});

function EntityCardView({ id, data, selected }: Pick<Props, "id" | "data" | "selected">) {
  const actions = useNodeActions();
  const { view } = data;
  const Icon = iconOf(view);
  const neighbors = view.entity?.neighbors ?? 0;
  const deleted = isDeleted(view);
  return (
    <>
      <div className={cn(surface(selected, data.mark), "flex items-center gap-2 border-l-3 border-(--node) pr-2 pl-2.5")}>
        <Icon aria-hidden className="size-4 shrink-0 text-(--node)" />
        <div className="min-w-0 flex-1">
          <Title view={view} className="text-sm font-medium" />
          <p className="truncate text-2xs text-muted-foreground">
            {deleted ? "Entidade excluída" : nodeKindLabel(view)}
            {view.entity && !view.entity.member && !deleted && " · fora da investigação"}
          </p>
        </div>
        <PinMark view={view} />
        {neighbors > 0 && !deleted && (
          <CardButton label={`Expandir: ${neighbors} fora do canvas`} onClick={() => actions.expand(id)}>
            +{neighbors}
          </CardButton>
        )}
      </div>
      <Badges view={view}>
        {deleted && view.ref_id && (
          <>
            <CardButton label="Restaurar a entidade" onClick={() => actions.restore(view.ref_id!)}>
              Restaurar
            </CardButton>
            <CardButton label="Remover do canvas" onClick={() => actions.remove([id])}>
              Remover do canvas
            </CardButton>
          </>
        )}
      </Badges>
    </>
  );
}

/** The picture of an evidence, from the vault. Without the desktop app there is none. */
function Thumbnail({ evidence }: { evidence: EvidenceCard }) {
  const [url, setUrl] = useState<string | null>(null);
  const { sha256, mime } = evidence;
  useEffect(() => {
    if (!sha256) return;
    let made: string | null = null;
    let gone = false;
    blobUrl(sha256, mime).then(
      (u) => {
        made = u;
        if (gone) URL.revokeObjectURL(u);
        else setUrl(u);
      },
      () => undefined,
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [sha256, mime]);
  return url ? <img src={url} alt="" draggable={false} className="size-14 shrink-0 rounded-md object-cover" /> : null;
}

const hostOf = (url: string | null) => (url && URL.canParse(url) ? new URL(url).hostname : null);

const EvidenceNode = memo(function EvidenceNode({ data, selected }: Props) {
  const lod = useLod();
  const exporting = useContext(ExportingContext);
  const { view } = data;
  const evidence = view.evidence;
  return (
    <Shell data={data}>
      <Ends />
      {lod === "dot" && <Dot selected={selected} mark={data.mark} />}
      {lod === "chip" && <Chip view={view} selected={selected} mark={data.mark} />}
      {lod === "full" && (
        <>
          <div className={cn(surface(selected, data.mark), "flex items-center gap-2 border-l-3 border-(--node) px-2.5")}>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <FileText aria-hidden className="size-3.5 shrink-0 text-(--node)" />
                <span className="truncate">{nodeTitle(view)}</span>
                <span className="ml-auto" />
                <PinMark view={view} />
              </p>
              {evidence && (
                <>
                  <p className="truncate text-2xs text-muted-foreground">
                    {[EVIDENCE_KIND_LABEL[evidence.kind], hostOf(evidence.url)].filter(Boolean).join(" · ")}
                  </p>
                  <p className="tabular truncate text-2xs text-faint-foreground">
                    {evidence.deleted_at ? "Evidência excluída" : `Coletada em ${formatDate(evidence.collected_at)}`}
                  </p>
                  {evidence.sha256 && (
                    <p className="truncate font-mono text-2xs text-faint-foreground">{shortHash(evidence.sha256)}</p>
                  )}
                </>
              )}
            </div>
            {evidence?.mime?.startsWith("image/") && !exporting && <Thumbnail evidence={evidence} />}
          </div>
          <Badges view={view} />
        </>
      )}
    </Shell>
  );
});

const NoteNode = memo(function NoteNode({ data, selected }: Props) {
  const lod = useLod();
  const { view } = data;
  const note = view.note;
  return (
    <Shell data={data}>
      <Ends />
      {lod === "dot" && <Dot selected={selected} mark={data.mark} />}
      {lod === "chip" && <Chip view={view} selected={selected} mark={data.mark} />}
      {lod === "full" && (
        <>
          <div className={cn(surface(selected, data.mark), "flex flex-col justify-center border-l-3 border-(--node) px-2.5")}>
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <StickyNote aria-hidden className="size-3.5 shrink-0 text-(--node)" />
              <span className="truncate">{nodeTitle(view)}</span>
              <span className="ml-auto" />
              <PinMark view={view} />
            </p>
            {note?.title && <p className="line-clamp-2 text-2xs break-words text-muted-foreground">{note.excerpt}</p>}
            <p className="truncate text-2xs text-faint-foreground">
              {nodeKindLabel(view)}
              {note?.hypothesis_state && ` · ${HYPOTHESIS_STATE_LABEL[note.hypothesis_state]}`}
              {note?.deleted_at && " · excluída"}
            </p>
          </div>
          <Badges view={view} />
        </>
      )}
    </Shell>
  );
});

// ------------------------------------------------------------------ group and text

const ClusterNode = memo(function ClusterNode({ id, data, selected }: Props) {
  const lod = useLod();
  const actions = useNodeActions();
  const { view } = data;
  const Chevron = view.collapsed ? ChevronRight : ChevronDown;
  const toggle = view.collapsed ? "Expandir grupo" : "Recolher grupo";
  return (
    <Shell data={data}>
      <Ends />
      <div
        className={cn(
          "size-full rounded-xl border border-[color-mix(in_oklab,var(--node)_45%,transparent)] bg-[color-mix(in_oklab,var(--node)_6%,transparent)]",
          selected && "shadow-[0_0_0_2px_var(--foreground)]",
          data.mark && "outline-2 outline-offset-4 outline-foreground/50",
        )}
      >
        <div className="flex h-11 items-center gap-2 px-2.5">
          {lod === "full" && (
            <Tip content={toggle}>
              <button
                type="button"
                aria-label={toggle}
                aria-expanded={!view.collapsed}
                className="nodrag nopan inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.collapse(id, !view.collapsed);
                }}
              >
                <Chevron className="size-3.5" />
              </button>
            </Tip>
          )}
          <span className={cn("truncate font-medium", lod === "full" ? "text-sm" : "text-lg")}>{nodeTitle(view)}</span>
          <span className="tabular text-xs text-muted-foreground">{data.count}</span>
          <span className="ml-auto" />
          <PinMark view={view} />
        </div>
      </div>
      {selected && !view.collapsed && (
        <NodeResizeControl
          position="bottom-right"
          minWidth={160}
          minHeight={80}
          onResizeEnd={(_, p) => actions.resize(id, { w: p.width, h: p.height })}
        />
      )}
    </Shell>
  );
});

const TextNode = memo(function TextNode({ id, data, selected }: Props) {
  const actions = useNodeActions();
  return (
    <Shell data={data}>
      <Ends />
      <div
        title={data.view.label ?? undefined}
        className={cn(
          "size-full overflow-hidden rounded-md px-2 py-1 text-sm break-words whitespace-pre-line text-(--node)",
          selected && "shadow-[0_0_0_2px_var(--foreground)]",
          data.mark && "outline-2 outline-offset-4 outline-foreground/50",
        )}
      >
        {data.view.label}
      </div>
      {selected && (
        <NodeResizeControl
          position="bottom-right"
          minWidth={80}
          minHeight={32}
          onResizeEnd={(_, p) => actions.resize(id, { w: p.width, h: p.height })}
        />
      )}
    </Shell>
  );
});

export const nodeTypes = {
  entity: EntityNode,
  evidence: EvidenceNode,
  note: NoteNode,
  cluster: ClusterNode,
  text: TextNode,
} satisfies Record<FlowNode["type"] & string, ComponentType<Props>> as NodeTypes;
