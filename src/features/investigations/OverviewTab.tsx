import type { ReactNode } from "react";
import { Link } from "react-router";
import { Waypoints } from "lucide-react";
import { canvasHref } from "@/app/links";
import { useDb } from "@/app/query";
import { AuditList } from "@/components/domain/audit-list";
import { EntityChip } from "@/components/domain/entity-chip";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/misc";
import {
  entityName,
  MEMBER_ROLE_LABEL,
  MEMBER_ROLES,
  type AuditEntry,
  type Investigation,
  type MemberRole,
} from "@/domain/model";
import { TagEditor } from "@/features/entities/TagEditor";
import { formatDateTime, formatRelative } from "@/lib/utils";
import { investigationCanvases, investigationPending } from "@/repo/investigations";
import { REVIEW_TABLES, type PendingCounts } from "@/repo/review";
import { useMembers, type Members } from "./useMembers";

const CHIPS_PER_ROLE = 24;
const RECENT = 8;

export type InvestigationTab = "overview" | "members" | "notes" | "evidence" | "activity";

export function OverviewTab({
  investigation,
  history,
  historyError,
  onTab,
}: {
  investigation: Investigation;
  history: AuditEntry[] | undefined;
  historyError: Error | null;
  onTab: (tab: InvestigationTab) => void;
}) {
  const { data: members, error: membersError } = useMembers(investigation.id);
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 px-6 py-5 @3xl:grid-cols-[minmax(0,1fr)_260px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Prose title="Propósito" text={investigation.purpose} empty="Sem propósito registrado." />
          <Prose title="Resumo" text={investigation.summary} empty="Sem resumo." />
          <Section
            title="Membros"
            actions={
              <Button size="xs" variant="ghost" onClick={() => onTab("members")}>
                Ver membros
              </Button>
            }
          >
            {members ? (
              <MembersByRole members={members} onMore={() => onTab("members")} />
            ) : (
              membersError && <Unread what="os membros" error={membersError} />
            )}
          </Section>
          <Section
            title="Atividade recente"
            actions={
              <Button size="xs" variant="ghost" onClick={() => onTab("activity")}>
                Ver tudo
              </Button>
            }
          >
            {history ? (
              <AuditList entries={history.slice(0, RECENT)} />
            ) : (
              historyError && <Unread what="a atividade" error={historyError} />
            )}
          </Section>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Section title="Etiquetas">
            <TagEditor itemType="investigation" itemId={investigation.id} />
          </Section>
          <PendingSection investigationId={investigation.id} />
          <CanvasSection investigationId={investigation.id} />
          <Section title="Registro">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <dt>Criada</dt>
              <dd className="tabular text-right text-foreground">{formatDateTime(investigation.created_at)}</dd>
              <dt>Atualizada</dt>
              <dd className="tabular text-right text-foreground">{formatDateTime(investigation.updated_at)}</dd>
            </dl>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Section({
  title,
  count,
  actions,
  children,
}: {
  title: string;
  count?: number;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <SectionHeader title={title} count={count} actions={actions} />
      {children}
    </section>
  );
}

const Muted = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

const Unread = ({ what, error }: { what: string; error: Error }) => (
  <Muted>
    Não foi possível ler {what}. {error.message}
  </Muted>
);

function Prose({ title, text, empty }: { title: string; text: string | null; empty: string }) {
  return (
    <Section title={title}>
      {text ? (
        <p className="selectable max-w-prose text-base leading-relaxed break-words whitespace-pre-wrap">{text}</p>
      ) : (
        <Muted>{empty}</Muted>
      )}
    </Section>
  );
}

function MembersByRole({ members, onMore }: { members: Members; onMore: () => void }) {
  if (members.entities.length === 0) return <Muted>Nenhum membro ainda.</Muted>;
  const withRole = (role: MemberRole) => members.entities.filter((e) => members.roles.get(e.id) === role);
  return (
    <div className="flex flex-col gap-3">
      {MEMBER_ROLES.map((role) => {
        const list = withRole(role);
        if (list.length === 0) return null;
        return (
          <div key={role} className="grid grid-cols-[96px_minmax(0,1fr)] gap-3">
            <div className="pt-0.5 text-xs text-muted-foreground">
              {MEMBER_ROLE_LABEL[role]} <span className="tabular text-faint-foreground">{list.length}</span>
            </div>
            <ul className="-ml-1 flex min-w-0 flex-wrap gap-x-1 gap-y-0.5">
              {list.slice(0, CHIPS_PER_ROLE).map((e) => (
                <li key={e.id} className="max-w-full min-w-0">
                  <EntityChip id={e.id} type={e.type} label={entityName(e)} />
                </li>
              ))}
              {list.length > CHIPS_PER_ROLE && (
                <li>
                  <Button size="xs" variant="ghost" onClick={onMore}>
                    Mais {list.length - CHIPS_PER_ROLE}
                  </Button>
                </li>
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

const plural = (n: number, one: string, many: string) => (n === 0 ? null : `${n} ${n === 1 ? one : many}`);

function pendingText(p: PendingCounts): string {
  return [
    plural(p.entities, "entidade", "entidades"),
    plural(p.attributes, "atributo", "atributos"),
    plural(p.relations, "relação", "relações"),
    plural(p.notes, "nota", "notas"),
  ]
    .filter(Boolean)
    .join(", ");
}

function PendingSection({ investigationId }: { investigationId: string }) {
  const { data, error } = useDb(
    ["investigation-page", investigationId, "pending"],
    (db) => investigationPending(db, investigationId),
    [...REVIEW_TABLES, "investigation_entity"],
  );
  return (
    <Section title="Aguardando revisão" count={data?.total}>
      {error && !data && <Unread what="as propostas" error={error} />}
      {data &&
        (data.total === 0 ? (
          <Muted>Nenhuma proposta pendente.</Muted>
        ) : (
          <div className="flex flex-col items-start gap-1">
            <Muted>{pendingText(data)}</Muted>
            <Link to="/review" className="rounded-sm text-sm underline underline-offset-4">
              Abrir a revisão
            </Link>
          </div>
        ))}
    </Section>
  );
}

function CanvasSection({ investigationId }: { investigationId: string }) {
  const { data, error } = useDb(
    ["investigation-page", investigationId, "canvases"],
    (db) => investigationCanvases(db, investigationId),
    ["canvas", "canvas_node"],
  );
  return (
    <Section title="Canvas" count={data?.length}>
      {error && !data && <Unread what="os canvas" error={error} />}
      {data?.length === 0 && <Muted>Nenhum canvas nesta investigação.</Muted>}
      <ul className="-mx-2 flex flex-col">
        {data?.map((c) => (
          <li key={c.id}>
            <Link
              to={canvasHref(c.id)}
              className="flex h-8 items-center gap-2 rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:bg-accent"
            >
              <Waypoints className="size-3.5 shrink-0 text-faint-foreground" />
              <span className="min-w-0 truncate">{c.name}</span>
              <span className="tabular ml-auto shrink-0 text-xs text-faint-foreground">
                {c.node_count === 1 ? "1 nó" : `${c.node_count} nós`} · {formatRelative(c.updated_at)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
