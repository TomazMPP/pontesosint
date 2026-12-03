/** The messages of a session, with each tool call as one row. */
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Ban, Check, Clock, ShieldAlert, X } from "lucide-react";
import { Spinner } from "@/components/ui/misc";
import { cn, formatDateTime } from "@/lib/utils";
import type { AgentToolCall, ToolCallStatus } from "@/repo/agent";
import { ApprovalCard } from "./ApprovalCard";
import { Caption, Disclosure, Verbatim } from "./bits";
import { CALL_STATUS, PERMISSION_LABEL, pretty, runEnd, runEndTone } from "./format";
import { usePanel } from "./panel-store";
import { RichText } from "./RichText";
import { conversation, type Item, type SessionData } from "./session";
import type { DbPermission } from "@/agent/types";

/** `noApprove` holds Aprovar back on every request, with why (`approveBlock`). */
export function Conversation({ data, noApprove = null }: { data: SessionData; noApprove?: string | null }) {
  const { last, lastStep } = data;
  const running = last.status === "running";
  const items = useMemo(() => conversation(data), [data]);
  const { box, content, onScroll } = useFollow(running, items.length);
  const answering = running && lastStep !== null && lastStep.finished_at === null;
  return (
    <div ref={box} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
      <div ref={content} className="flex min-w-0 flex-col gap-3 p-4">
        <div role="log" aria-label="Conversa" className="flex min-w-0 flex-col gap-3">
          {items.map((item) => (
            <ItemView key={item.key} item={item} noApprove={noApprove} />
          ))}
        </div>
        {answering && <LiveAnswer runId={last.id} step={lastStep.step} />}
      </div>
    </div>
  );
}

/** Keeps the end in view as items arrive and while a run writes, unless the person scrolled up. */
function useFollow(writing: boolean, count: number) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count]);
  useEffect(() => {
    if (!writing || !content.current) return;
    const observer = new ResizeObserver(() => {
      if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
    });
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [writing]);
  const onScroll = () => {
    const el = box.current;
    if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };
  return { box, content, onScroll };
}

function ItemView({ item, noApprove }: { item: Item; noApprove: string | null }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="selectable rounded-md bg-sunken px-3 py-2 text-sm break-words whitespace-pre-wrap">
          <span className="sr-only">Você: </span>
          {item.text}
        </div>
      );
    case "text":
      return <RichText text={item.text} />;
    case "reasoning":
      return (
        <Disclosure summary="Resumo do raciocínio">
          <RichText text={item.text} className="text-muted-foreground" />
        </Disclosure>
      );
    case "notice":
      return (
        <Disclosure summary="Aviso do app ao modelo">
          <Verbatim label="Aviso do app" text={item.text} />
        </Disclosure>
      );
    case "call":
      return (
        <div className="flex min-w-0 flex-col gap-2">
          <CallRow name={item.name} call={item.call} />
          {item.approval?.status === "pending" && <ApprovalCard approval={item.approval} noApprove={noApprove} />}
        </div>
      );
    case "end":
      return (
        <p
          className={cn(
            "border-t border-border pt-2 text-xs break-words text-faint-foreground",
            runEndTone(item.run) === "error" && "text-destructive",
            runEndTone(item.run) === "warning" && "text-warning",
          )}
        >
          {runEnd(item.run)} {formatDateTime(item.run.finished_at)}
        </p>
      );
  }
}

const CALL_ICON: Record<ToolCallStatus, ReactNode> = {
  running: <Spinner />,
  ok: <Check className="size-3.5" aria-hidden />,
  error: <X className="size-3.5 text-destructive" aria-hidden />,
  denied: <Ban className="size-3.5" aria-hidden />,
  awaiting_approval: <Clock className="size-3.5 text-warning" aria-hidden />,
};

function CallRow({ name, call }: { name: string; call: AgentToolCall | null }) {
  if (!call) return <p className="font-mono text-xs text-faint-foreground">{name}</p>;
  return (
    <Disclosure
      summary={
        <>
          {CALL_ICON[call.status]}
          <span className="sr-only">{CALL_STATUS[call.status]}:</span>
          <code className="min-w-0 shrink-0 truncate font-mono text-foreground">{name}</code>
          <span className="min-w-0 flex-1 truncate">{call.output?.summary}</span>
          {call.tainted && <ShieldAlert className="size-3.5 shrink-0 text-warning" aria-label="Conteúdo de fora" />}
        </>
      }
    >
      <p className="text-xs text-muted-foreground">
        {CALL_STATUS[call.status]} · permissão de {PERMISSION_LABEL[call.permission as DbPermission] ?? call.permission} ·{" "}
        {formatDateTime(call.started_at)}
        {call.tainted && " · conteúdo de fora"}
      </p>
      <Caption>Entrada</Caption>
      <Verbatim label={`Entrada de ${name}`} text={pretty(call.input)} />
      {call.output && (
        <>
          <Caption>Resultado que foi ao modelo</Caption>
          <Verbatim label={`Resultado de ${name}`} text={call.output.text} />
        </>
      )}
    </Disclosure>
  );
}

/** The answer being written, until it is stored. */
function LiveAnswer({ runId, step }: { runId: string; step: number }) {
  const live = usePanel((s) => s.live[runId]);
  const now = live?.step === step ? live : null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {now?.text && <RichText text={now.text} />}
      {!now?.text && now?.reasoning && <RichText text={now.reasoning} className="text-muted-foreground" />}
      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner />
        {now?.tool ? (
          <span>
            Preparando <code className="font-mono">{now.tool}</code>
          </span>
        ) : (
          "Respondendo"
        )}
      </p>
    </div>
  );
}
