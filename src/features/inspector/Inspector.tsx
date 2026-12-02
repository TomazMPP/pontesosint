/**
 * Details panel for the current selection. Feature modules extend this with
 * richer views; the base version covers entities and evidence.
 */
import { Link } from "react-router";
import { ArrowUpRight, MousePointerClick } from "lucide-react";
import { useUi } from "@/app/store";
import { useDb } from "@/app/query";
import { entityHref, evidenceHref } from "@/app/links";
import { getEntity, ENTITY_TABLES } from "@/repo/entities";
import { listAttributes, listRelations, ATTRIBUTE_TABLES, RELATION_TABLES } from "@/repo/statements";
import { getEvidence, EVIDENCE_TABLES } from "@/repo/evidence";
import { ENTITY_TYPE_LABEL, EVIDENCE_KIND_LABEL, propLabel } from "@/domain/model";
import { EntityAvatar } from "@/components/domain/entity-icon";
import { OriginBadge, ReviewBadge, StatusMark } from "@/components/domain/status";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { buttonVariants } from "@/components/ui/button";
import { formatDateTime, shortHash } from "@/lib/utils";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] gap-2 py-1 text-sm">
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

function EntityDetails({ id }: { id: string }) {
  const { data: entity, isLoading } = useDb(["entity", id], (db) => getEntity(db, id), ENTITY_TABLES);
  const { data: attrs = [] } = useDb(["attributes", id], (db) => listAttributes(db, id), ATTRIBUTE_TABLES);
  const { data: rels = [] } = useDb(["relations", id], (db) => listRelations(db, id), RELATION_TABLES.concat("entity"));
  if (isLoading) return <Spinner className="m-4" />;
  if (!entity) return <EmptyState title="Registro não encontrado" description="Ele pode ter sido excluído." />;
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-3">
        <EntityAvatar type={entity.type} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold">{entity.label}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {ENTITY_TYPE_LABEL[entity.type]}
            <OriginBadge origin={entity.origin} />
            <ReviewBadge state={entity.review_state} />
          </div>
        </div>
      </div>
      {entity.summary && <p className="text-sm text-muted-foreground">{entity.summary}</p>}
      <Link to={entityHref(entity.id)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
        Abrir perfil <ArrowUpRight />
      </Link>
      {attrs.length > 0 && (
        <dl>
          {attrs.slice(0, 12).map((a) => (
            <Row key={a.id} label={propLabel(a.prop)}>
              <span className="inline-flex items-center gap-1.5">
                <StatusMark status={a.status} />
                {a.value}
              </span>
            </Row>
          ))}
        </dl>
      )}
      <div className="text-xs text-faint-foreground">
        {attrs.length} atributos · {rels.length} relações · atualizado {formatDateTime(entity.updated_at)}
      </div>
    </div>
  );
}

function EvidenceDetails({ id }: { id: string }) {
  const { data: ev, isLoading } = useDb(["evidence", id], (db) => getEvidence(db, id), EVIDENCE_TABLES);
  if (isLoading) return <Spinner className="m-4" />;
  if (!ev) return <EmptyState title="Evidência não encontrada" />;
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="text-base font-semibold">{ev.title}</div>
      <dl>
        <Row label="Tipo">{EVIDENCE_KIND_LABEL[ev.kind]}</Row>
        {ev.url && <Row label="URL">{ev.url}</Row>}
        <Row label="Coletada">{formatDateTime(ev.collected_at)}</Row>
        {ev.tool && <Row label="Ferramenta">{ev.tool}</Row>}
        {ev.sha256 && (
          <Row label="SHA-256">
            <span className="font-mono text-xs">{shortHash(ev.sha256)}</span>
          </Row>
        )}
      </dl>
      <Link to={evidenceHref(ev.id)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
        Abrir evidência <ArrowUpRight />
      </Link>
    </div>
  );
}

export function Inspector() {
  const selection = useUi((s) => s.selection);
  if (!selection)
    return (
      <EmptyState
        icon={<MousePointerClick />}
        title="Nada selecionado"
        description="Selecione uma pessoa, entidade ou evidência para ver os detalhes aqui."
        className="h-full"
      />
    );
  if (selection.kind === "entity") return <EntityDetails id={selection.id} />;
  if (selection.kind === "evidence") return <EvidenceDetails id={selection.id} />;
  return <EmptyState title="Sem detalhes para este item" className="h-full" />;
}
