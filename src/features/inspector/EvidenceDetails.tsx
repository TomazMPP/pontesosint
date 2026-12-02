import { useAction, useDb } from "@/app/query";
import { evidenceHref } from "@/app/links";
import { useUi } from "@/app/store";
import type { SqlDriver } from "@/lib/db/driver";
import {
  actorLabel,
  EVIDENCE_KIND_LABEL,
  RELIABILITY_LABEL,
  STANCE_LABEL,
  type EntityType,
  type Evidence,
} from "@/domain/model";
import { EVIDENCE_TABLES, evidenceEntities, getEvidence, restoreEvidence, type EvidenceView } from "@/repo/evidence";
import { userCtx } from "@/lib/db";
import { cn, formatBytes, formatDateTime } from "@/lib/utils";
import { EntityChip } from "@/components/domain/entity-chip";
import { OriginBadge, StatusBadge } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/misc";
import { formatPartial } from "@/features/entities/profile/dates";
import { TagEditor } from "@/features/entities/TagEditor";
import { Notice, PanelBody, PanelLink, PanelMissing, PanelPending, Row } from "./parts";
import { evidenceUses, type EvidenceUse } from "./queries";

const TABLES = [
  ...EVIDENCE_TABLES,
  "source",
  "evidence_entity",
  "citation",
  "entity",
  "attribute",
  "relation",
  "note",
  "match_judgement",
];

async function load(db: SqlDriver, id: string) {
  const evidence = await getEvidence(db, id);
  if (!evidence) return null;
  const [entities, uses] = await Promise.all([evidenceEntities(db, id), evidenceUses(db, id)]);
  return { evidence, entities, uses };
}

function FileRows({ ev }: { ev: Evidence }) {
  return (
    <>
      {ev.filename && (
        <Row label="Arquivo">
          <span className="selectable">{ev.filename}</span>
        </Row>
      )}
      {(ev.mime || ev.size != null) && (
        <Row label="Formato">{[ev.mime, ev.size == null ? null : formatBytes(ev.size)].filter(Boolean).join(" · ")}</Row>
      )}
      {ev.sha256 && (
        <Row label="SHA-256">
          <span className="selectable font-mono text-xs break-all">{ev.sha256}</span>
        </Row>
      )}
    </>
  );
}

function EvidenceData({ ev }: { ev: EvidenceView }) {
  return (
    <dl>
      {ev.url && (
        <Row label="URL">
          <span className="selectable font-mono text-xs break-all">{ev.url}</span>
        </Row>
      )}
      {ev.source_name && (
        <Row label="Fonte">
          {ev.source_name}
          {ev.source_reliability && (
            <span className="block text-xs text-muted-foreground">{RELIABILITY_LABEL[ev.source_reliability]}</span>
          )}
        </Row>
      )}
      <Row label="Coletada">
        <span className="tabular">{formatDateTime(ev.collected_at)}</span> por {actorLabel(ev.collector)}
      </Row>
      {ev.published_at && <Row label="Publicada">{formatPartial(ev.published_at)}</Row>}
      {ev.tool && <Row label="Ferramenta">{[ev.tool, ev.tool_version].filter(Boolean).join(" ")}</Row>}
      <FileRows ev={ev} />
    </dl>
  );
}

function Use({ use }: { use: EvidenceUse }) {
  const select = useUi((s) => s.select);
  const { selection } = use;
  const label = <span className={cn("break-words", use.retracted && "line-through")}>{use.label}</span>;
  return (
    <li className="flex flex-col gap-1 py-2 text-sm">
      <div className="flex min-w-0 items-baseline gap-1.5">
        {use.status && <StatusBadge status={use.status} compact />}
        {selection ? (
          <button
            type="button"
            onClick={() => select(selection)}
            className="min-w-0 rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
          >
            {label}
          </button>
        ) : (
          <span className="min-w-0 text-muted-foreground">{label}</span>
        )}
      </div>
      {use.quote && (
        <blockquote className="selectable border-l border-border-strong pl-2 break-words whitespace-pre-wrap text-muted-foreground">
          {use.quote}
        </blockquote>
      )}
      <p className="text-xs text-faint-foreground">
        {[STANCE_LABEL[use.stance], use.locator, use.retracted ? "afirmação retratada" : null].filter(Boolean).join(" · ")}
      </p>
    </li>
  );
}

export function EvidenceDetails({ id }: { id: string }) {
  const { data, error } = useDb(["inspector", "evidence", id], (db) => load(db, id), TABLES);
  const restore = useAction(() => restoreEvidence(userCtx(), id), {
    success: "Evidência restaurada",
    error: "Não foi possível restaurar a evidência",
  });
  if (data === undefined) return <PanelPending error={error} />;
  if (!data) return <PanelMissing title="Evidência não encontrada" />;
  const { evidence: ev, entities, uses } = data;
  return (
    <PanelBody>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {EVIDENCE_KIND_LABEL[ev.kind]}
          <OriginBadge origin={ev.origin} />
        </div>
        <p className="selectable text-base font-semibold break-words">{ev.title}</p>
      </div>
      {ev.deleted_at && (
        <Notice
          title={`Excluída em ${formatDateTime(ev.deleted_at)}`}
          action={
            <Button size="xs" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
              Restaurar
            </Button>
          }
        />
      )}
      <PanelLink to={evidenceHref(ev.id)}>Abrir evidência</PanelLink>
      {ev.description && <p className="selectable text-sm break-words whitespace-pre-wrap">{ev.description}</p>}
      <EvidenceData ev={ev} />
      {!ev.deleted_at && <TagEditor itemType="evidence" itemId={ev.id} />}
      {entities.length > 0 && (
        <section>
          <SectionHeader title="Entidades" count={entities.length} />
          <ul className="-ml-1 flex flex-wrap gap-1 py-1">
            {entities.map((e) => (
              <li key={e.id} className="flex max-w-full min-w-0">
                <EntityChip id={e.id} type={e.type as EntityType} label={e.label} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <SectionHeader title="Onde é usada" count={uses.length} />
        {uses.length > 0 ? (
          <ul className="divide-y divide-border">
            {uses.map((u) => (
              <Use key={u.id} use={u} />
            ))}
          </ul>
        ) : (
          <p className="py-2 text-sm text-muted-foreground">Ainda não apoia nem contradiz nada.</p>
        )}
      </section>
    </PanelBody>
  );
}
