/** Pieces every kind of detail shares. */
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ArrowUpRight, Check, X } from "lucide-react";
import type { Attribute } from "@/domain/model";
import type { ReviewState } from "@/repo/core";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { attributeText } from "@/features/entities/profile/statement";

export function PanelBody({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col gap-5 overflow-y-auto p-4">{children}</div>;
}

/** What shows while a record is read, or when reading it failed. */
export function PanelPending({ error }: { error: Error | null }) {
  if (!error) return <Spinner className="m-4" />;
  return <EmptyState title="Não foi possível ler este registro" description={error.message} className="h-full" />;
}

export function PanelMissing({ title }: { title: string }) {
  return (
    <EmptyState
      title={title}
      description="O registro não existe mais. O histórico guarda o que foi feito com ele."
      className="h-full"
    />
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] gap-2 py-1 text-sm">
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

/** Read character by character: handles, ids, hashes and addresses. */
const MONO_PROPS = new Set(["username", "platform_id", "website", "avatar_hash"]);

export function AttributeValue({ attr, className }: { attr: Attribute; className?: string }) {
  return (
    <span
      className={cn("min-w-0 break-words whitespace-pre-wrap", MONO_PROPS.has(attr.prop) && "font-mono", className)}
    >
      {attributeText(attr)}
    </span>
  );
}

export function PanelLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={buttonVariants({ variant: "secondary", size: "sm" })}>
      {children} <ArrowUpRight />
    </Link>
  );
}

/** Calm statement that a record is deleted or retracted, with the way back. */
export function Notice({ title, detail, action }: { title: string; detail?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-md bg-sunken px-3 py-2">
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{title}</p>
        {detail && <p className="selectable break-words text-muted-foreground">{detail}</p>}
      </div>
      {action}
    </div>
  );
}

/** Accept or reject a machine proposal; a rejected one can still be accepted. */
export function ReviewActions({
  state,
  onReview,
  busy,
}: {
  state: ReviewState;
  onReview: (state: "accepted" | "rejected") => void;
  busy: boolean;
}) {
  if (state === "accepted") return null;
  return (
    <div className="flex items-center gap-1.5">
      <Button size="xs" disabled={busy} onClick={() => onReview("accepted")}>
        <Check /> Aceitar
      </Button>
      {state === "pending" && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => onReview("rejected")}>
          <X /> Rejeitar
        </Button>
      )}
    </div>
  );
}
