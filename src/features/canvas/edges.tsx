/**
 * Edges of the canvas. The shape of the line is the status, as in StatusMark;
 * colour never is. Links and annotations use no status shape, so that nobody
 * reads them as statements.
 */
import { memo, type ComponentType, type ReactNode } from "react";
import { EdgeLabelRenderer, useInternalNode, type EdgeProps, type EdgeTypes } from "@xyflow/react";
import { StickyNote } from "lucide-react";
import { relationLabel, STATUS_LABEL, type Status } from "@/domain/model";
import { ReviewBadge, StatusMark } from "@/components/domain/status";
import { cn } from "@/lib/utils";
import { useLod, type Lod } from "./context";
import { DOT_RADIUS, edgeLine, type End, type Line } from "./geometry";
import type { AnnotationFlowEdge, FlowNode, LinkFlowEdge, RelationEdgeData, RelationFlowEdge } from "./view";

/** The node as an end of a line, or null while React Flow does not know it. */
function useEnd(nodeId: string, lod: Lod): End | null {
  const node = useInternalNode<FlowNode>(nodeId);
  if (!node) return null;
  const { x, y } = node.internals.positionAbsolute;
  const w = node.measured.width ?? node.width ?? 0;
  const h = node.measured.height ?? node.height ?? 0;
  return { x, y, w, h, dot: lod === "dot" && node.type !== "cluster" && node.type !== "text" };
}

function useLine(source: string, target: string, lod: Lod, bend?: number): Line | null {
  const a = useEnd(source, lod);
  const b = useEnd(target, lod);
  return a && b && edgeLine(a, b, bend);
}

const DIM = 0.15;
const PENDING = 0.55;

function StatusStroke({ status, path }: { status: Status; path: string }) {
  if (status === "claim") {
    return (
      <>
        <path d={path} fill="none" stroke="var(--foreground)" strokeWidth={4.5} />
        <path d={path} fill="none" stroke="var(--background)" strokeWidth={2} />
      </>
    );
  }
  if (status === "hypothesis") {
    return <path d={path} fill="none" stroke="var(--foreground)" strokeWidth={2.2} strokeLinecap="round" strokeDasharray="0.1 5.5" />;
  }
  return (
    <path
      d={path}
      fill="none"
      stroke="var(--foreground)"
      strokeWidth={1.5}
      strokeDasharray={status === "inference" ? "7 5" : undefined}
    />
  );
}

/** A label in the middle of the line. Clicks on it reach the edge. */
function EdgeLabel({ line, className, children }: { line: Line; className?: string; children: ReactNode }) {
  return (
    <EdgeLabelRenderer>
      <div
        className={cn("nodrag nopan pointer-events-auto absolute max-w-56 cursor-pointer", className)}
        style={{ transform: `translate(-50%, -50%) translate(${line.middle.x}px, ${line.middle.y}px)` }}
      >
        {children}
      </div>
    </EdgeLabelRenderer>
  );
}

function RelationLabel({ data, selected }: { data: RelationEdgeData; selected: boolean | undefined }) {
  const { relations, status } = data;
  const [first] = relations;
  return (
    // Pending fades the chip, not its text.
    <div
      className={cn(
        "rounded-md",
        data.pending ? "bg-card/60" : "bg-card",
        selected ? "shadow-[0_0_0_1.5px_var(--foreground)]" : "shadow-e1",
      )}
    >
      <div className={cn("flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-2xs", status === "hypothesis" && "hatch")}>
        <StatusMark status={status} />
        {relations.length > 1 ? (
          <span className="font-medium whitespace-nowrap">{relations.length} relações</span>
        ) : (
          <>
            <span className="truncate font-medium">{relationLabel(first.type)}</span>
            <span className="text-muted-foreground">{STATUS_LABEL[status]}</span>
            {data.showConfidence && first.confidence != null && (
              <span className="tabular text-muted-foreground">{first.confidence}%</span>
            )}
            <ReviewBadge state={first.review_state} className="h-4" />
          </>
        )}
      </div>
    </div>
  );
}

const RelationEdge = memo(function RelationEdge({ source, target, selected, data }: EdgeProps<RelationFlowEdge>) {
  const lod = useLod();
  const line = useLine(source, target, lod);
  if (!line || !data) return null;
  const opacity = data.dim ? DIM : data.pending ? PENDING : 1;
  const tip = `translate(${line.to.x} ${line.to.y}) rotate(${line.angle})`;
  return (
    <>
      <path className="canvas-halo" d={line.path} fill="none" data-mark={data.mark || undefined} />
      <g opacity={opacity}>
        <StatusStroke status={data.status} path={line.path} />
        {data.arrow && <path d="M2,0 L-9,-5 L-9,5 Z" fill="var(--foreground)" transform={tip} />}
      </g>
      <path className="react-flow__edge-interaction" d={line.path} fill="none" strokeOpacity={0} strokeWidth={20} />
      {(lod === "full" || selected) && (
        <EdgeLabel line={line} className={data.dim ? "opacity-20" : undefined}>
          <RelationLabel data={data} selected={selected} />
        </EdgeLabel>
      )}
    </>
  );
});

const LinkEdge = memo(function LinkEdge({ source, target, data }: EdgeProps<LinkFlowEdge>) {
  const line = useLine(source, target, useLod());
  if (!line) return null;
  return <path d={line.path} fill="none" stroke="var(--faint-foreground)" strokeWidth={1} opacity={data?.dim ? DIM : 1} />;
});

/** Annotations bend, so that they do not lie on top of a relation of the same pair. */
const BEND = DOT_RADIUS * 2;

const AnnotationEdge = memo(function AnnotationEdge({ source, target, data }: EdgeProps<AnnotationFlowEdge>) {
  const lod = useLod();
  const line = useLine(source, target, lod, BEND);
  if (!line) return null;
  return (
    <>
      <g opacity={data?.dim ? DIM : 1}>
        <path d={line.path} fill="none" stroke="var(--faint-foreground)" strokeWidth={1} />
        <circle cx={line.to.x} cy={line.to.y} r={3} fill="var(--faint-foreground)" />
      </g>
      {lod === "full" && data?.label && (
        <EdgeLabel line={line} className={cn("pointer-events-none cursor-default", data.dim && "opacity-20")}>
          <span className="flex items-center gap-1 rounded-md bg-background px-1 text-2xs text-muted-foreground italic">
            <StickyNote aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{data.label}</span>
          </span>
        </EdgeLabel>
      )}
    </>
  );
});

export const edgeTypes = {
  relation: RelationEdge,
  link: LinkEdge,
  annotation: AnnotationEdge,
} satisfies Record<string, ComponentType<never>> as EdgeTypes;
