/** Audit trail in words: who did what to which record, with the changed values. */
import { useDb } from "@/app/query";
import { auditPayload, auditSubjects } from "@/repo/audit";
import type { AuditAction } from "@/repo/core";
import {
  actorLabel,
  EVIDENCE_KIND_LABEL,
  HYPOTHESIS_STATE_LABEL,
  INVESTIGATION_STATUS_LABEL,
  JUDGEMENT_LABEL,
  MATCH_TIER_LABEL,
  MEMBER_ROLE_LABEL,
  NOTE_KIND_LABEL,
  relationLabel,
  STATUS_LABEL,
  type AuditEntry,
} from "@/domain/model";
import { EmptyState } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { cn, formatDateTime, formatRelative } from "@/lib/utils";

const TABLE_LABEL: Record<string, string> = {
  entity: "entidade",
  attribute: "atributo",
  relation: "relação",
  evidence: "evidência",
  citation: "citação",
  note: "nota",
  investigation: "investigação",
  investigation_entity: "membro",
  investigation_evidence: "evidência da investigação",
  evidence_entity: "evidência da entidade",
  note_entity: "nota da entidade",
  source: "fonte",
  tag: "etiqueta",
  tagging: "etiqueta",
  match_judgement: "identidade",
  canvas: "canvas",
  canvas_node: "item do canvas",
  canvas_annotation: "anotação do canvas",
  canvas_hidden_relation: "relação escondida no canvas",
  report: "relatório",
  report_export: "exportação de relatório",
  setting: "preferência",
  tool_run: "busca",
  tool_result: "resultado de busca",
  agent_session: "sessão do agente",
  agent_run: "execução do agente",
  agent_tool_call: "chamada do agente",
  approval: "pedido do agente",
  database: "banco de dados",
};

/** Status values of the tables that have their own, by table. Others use STATUS_LABEL. */
const STATUS_BY_TABLE: Record<string, Record<string, string>> = {
  investigation: INVESTIGATION_STATUS_LABEL,
  agent_run: {
    running: "Em andamento",
    waiting_approval: "Esperando aprovação",
    completed: "Concluída",
    failed: "Falhou",
    cancelled: "Cancelada",
    limit_reached: "Limite atingido",
  },
  approval: { pending: "Pendente", approved: "Aprovado", rejected: "Rejeitado", expired: "Expirado" },
  tool_run: {
    queued: "Na fila",
    running: "Em andamento",
    completed: "Concluída",
    failed: "Falhou",
    cancelled: "Interrompida",
  },
  report: { draft: "Rascunho", final: "Final" },
};

const TRIAGE_LABEL: Record<string, string> = { new: "Por triar", accepted: "Aceito", dismissed: "Descartado" };

const ACTION_LABEL: Record<AuditAction, string> = {
  create: "criou",
  update: "alterou",
  retract: "retratou",
  restore: "restaurou",
  delete: "excluiu",
  review: "revisou",
  link: "ligou",
  unlink: "desligou",
  merge: "uniu",
  unmerge: "desfez a união de",
  promote: "promoveu a fato",
  export: "exportou",
};

const FIELD_LABEL: Record<string, string> = {
  label: "nome",
  title: "título",
  summary: "resumo",
  purpose: "propósito",
  body: "texto",
  value: "valor",
  prop: "propriedade",
  type: "tipo",
  status: "status",
  confidence: "confiança",
  credibility: "credibilidade",
  reliability: "confiabilidade",
  valid_from: "válido desde",
  valid_to: "válido até",
  role: "papel",
  kind: "tipo",
  hypothesis_state: "estado",
  judgement: "decisão",
  tier: "nível",
  url: "URL",
  description: "descrição",
  published_at: "publicação",
  rank: "prioridade",
  name: "nome",
  error: "erro",
  triage: "triagem",
  decision_note: "observação",
  version: "versão",
};

/** Columns that say nothing to a reader, or repeat what the sentence says. */
const HIDDEN = new Set(["updated_at", "updated_by", "deleted_at", "retracted_at", "retraction_reason", "review_state", "value_norm"]);

function shown(entry: AuditEntry, field: string, value: unknown): string {
  if (value == null || value === "") return "vazio";
  const v = String(value);
  const maps: Record<string, Record<string, string>> = {
    status: STATUS_BY_TABLE[entry.tbl] ?? STATUS_LABEL,
    triage: TRIAGE_LABEL,
    role: MEMBER_ROLE_LABEL,
    hypothesis_state: HYPOTHESIS_STATE_LABEL,
    judgement: JUDGEMENT_LABEL,
    tier: MATCH_TIER_LABEL,
  };
  if (field === "type" && entry.tbl === "relation") return relationLabel(v);
  if (field === "kind") {
    const kinds: Record<string, string> = entry.tbl === "note" ? NOTE_KIND_LABEL : EVIDENCE_KIND_LABEL;
    return kinds[v] ?? v;
  }
  if (field === "confidence") return `${v}%`;
  return maps[field]?.[v] ?? (typeof value === "object" ? JSON.stringify(value) : v);
}

function verb(entry: AuditEntry): string {
  if (entry.action === "review") {
    const after = auditPayload(entry).after;
    if (entry.tbl === "approval") {
      return after?.status === "approved" ? "aprovou" : after?.status === "rejected" ? "rejeitou" : ACTION_LABEL.review;
    }
    if (entry.tbl === "tool_result") {
      return after?.triage === "accepted" ? "aceitou" : after?.triage === "dismissed" ? "descartou" : ACTION_LABEL.review;
    }
    const state = after?.review_state;
    return state === "accepted" ? "aceitou" : state === "rejected" ? "rejeitou" : ACTION_LABEL.review;
  }
  if (entry.action === "update") {
    const after = auditPayload(entry).after;
    if (entry.tbl === "entity" && after && "canonical_id" in after) return "mudou o grupo de identidade da";
    if (entry.tbl === "match_judgement" && after?.signal) return "registrou um sinal na";
  }
  return ACTION_LABEL[entry.action as AuditAction] ?? entry.action;
}

function Changes({ entry }: { entry: AuditEntry }) {
  const { before, after } = auditPayload(entry);
  if (!before || !after) return null;
  // A write may restate a value it kept (a run that ended without error).
  const fields = Object.keys(after).filter(
    (f) => !HIDDEN.has(f) && FIELD_LABEL[f] && shown(entry, f, before[f]) !== shown(entry, f, after[f]),
  );
  if (fields.length === 0) return null;
  return (
    <ul className="mt-0.5 flex flex-col gap-0.5 text-xs text-muted-foreground">
      {fields.map((f) => (
        <li key={f} className="min-w-0 break-words">
          {FIELD_LABEL[f]}: <span className="line-through decoration-faint-foreground">{shown(entry, f, before[f])}</span>{" "}
          <span aria-label="agora">→</span> <span className="text-foreground">{shown(entry, f, after[f])}</span>
        </li>
      ))}
    </ul>
  );
}

export function AuditList({ entries, className }: { entries: AuditEntry[]; className?: string }) {
  const { data: subjects } = useDb(
    ["audit-subjects", entries.map((e) => e.id)],
    (db) => auditSubjects(db, entries),
    ["audit_log"],
    { keepPrevious: true },
  );
  if (entries.length === 0) {
    return <EmptyState title="Sem histórico" description="As alterações feitas aqui aparecem nesta lista." />;
  }
  return (
    <ol className={cn("flex flex-col", className)}>
      {entries.map((e) => (
        <li key={e.id} className="grid grid-cols-[88px_1fr] gap-3 border-b border-border/60 py-2 text-sm last:border-b-0">
          <Tip content={formatDateTime(e.ts)}>
            <time dateTime={e.ts} className="tabular truncate pt-px text-xs text-faint-foreground">
              {formatRelative(e.ts)}
            </time>
          </Tip>
          <div className="min-w-0">
            <p className="break-words text-muted-foreground">
              <span className="text-foreground">{actorLabel(e.actor)}</span> {verb(e)} {TABLE_LABEL[e.tbl] ?? e.tbl}
              {subjects?.get(e.id) && <span className="text-foreground"> {subjects.get(e.id)}</span>}
            </p>
            <Changes entry={e} />
            {e.reason && <p className="mt-0.5 text-xs text-muted-foreground">Motivo: {e.reason}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}
