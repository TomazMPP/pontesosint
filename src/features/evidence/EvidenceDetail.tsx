/** The detail pane of one evidence: content, provenance, links, where it is cited and its history. */
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { Download, FolderPlus, MoreHorizontal, Plus, Trash2, Unlink, X } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import {
  actorLabel,
  EVIDENCE_KIND_LABEL,
  RELIABILITY,
  RELIABILITY_LABEL,
  STANCE_LABEL,
  type EntityType,
  type Reliability,
} from "@/domain/model";
import {
  citationsOfEvidence,
  deleteEvidence,
  evidenceEntities,
  evidenceHistory,
  EVIDENCE_TABLES,
  getEvidence,
  linkEvidenceEntity,
  restoreEvidence,
  setSourceReliability,
  unlinkEvidenceEntity,
  updateEvidence,
  type EvidencePatch,
  type EvidenceView,
} from "@/repo/evidence";
import { addEvidenceToInvestigation } from "@/repo/investigations";
import { useInvestigations } from "@/features/investigations/scope";
import { userCtx } from "@/lib/db";
import { confirmAction } from "@/lib/confirm";
import { ipc } from "@/lib/ipc";
import { cn, formatBytes, formatDate, formatDateTime } from "@/lib/utils";
import { AuditList } from "@/components/domain/audit-list";
import { EntityChip } from "@/components/domain/entity-chip";
import { EntitySearchList } from "@/components/domain/entity-picker";
import { OriginBadge } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { EmptyState, SectionHeader, Spinner } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { TagEditor } from "@/features/entities/TagEditor";
import { CopyValue } from "./CopyValue";
import { useEdits } from "./edits";
import { KIND_OPTIONS } from "./EvidenceFields";
import { EvidenceViewer } from "./EvidenceViewer";
import { citedTarget, exportName, vaultMessage } from "./view";

const NO_PATCH: EvidencePatch = {};
const RELIABILITY_OPTIONS = RELIABILITY.map((value) => ({ value, label: RELIABILITY_LABEL[value] }));

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** A part of the pane that could not be read. */
function ReadError({ title, error, className }: { title: string; error: Error; className?: string }) {
  return <EmptyState title={title} description={`Nada foi alterado. ${error.message}`} className={className} />;
}

/** The editable fields. Hash, collection date and URL are provenance and stay as collected. */
function EditForm({ evidence }: { evidence: EvidenceView }) {
  const patch = useEdits((s) => s.patches[evidence.id]) ?? NO_PATCH;
  const { setPatch, clearSaved } = useEdits.getState();
  const onPatch = (next: EvidencePatch) => setPatch(evidence.id, next);
  const dirty = Object.keys(patch).length > 0;
  const save = useAction(
    async (p: EvidencePatch) => {
      await updateEvidence(userCtx(), evidence.id, p);
      // Not in a callback of the form, which is gone if another row was opened meanwhile.
      clearSaved(evidence.id, p);
    },
    { error: "Não foi possível salvar. O que você digitou continua no formulário." },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (dirty && !save.isPending) save.mutate(patch);
  };
  const locked = !!evidence.deleted_at;
  return (
    <form
      className="grid grid-cols-1 gap-3 @min-[340px]:grid-cols-2"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        e.currentTarget.requestSubmit();
      }}
    >
      <Field label="Título" className="col-span-full">
        <Input
          value={patch.title ?? evidence.title}
          disabled={locked}
          onChange={(e) => onPatch({ ...patch, title: e.target.value })}
        />
      </Field>
      <Field label="Tipo">
        <Select
          value={patch.kind ?? evidence.kind}
          disabled={locked}
          onValueChange={(kind) => onPatch({ ...patch, kind })}
          options={KIND_OPTIONS}
        />
      </Field>
      <Field label="Publicado em">
        <Input
          type="date"
          // A published time from a tool still shows its day.
          value={(patch.publishedAt ?? evidence.published_at ?? "").slice(0, 10)}
          disabled={locked}
          onChange={(e) => onPatch({ ...patch, publishedAt: e.target.value })}
        />
      </Field>
      <Field label="Notas" className="col-span-full">
        <Textarea
          value={patch.description ?? evidence.description ?? ""}
          disabled={locked}
          className="min-h-14"
          placeholder="Contexto da coleta"
          onChange={(e) => onPatch({ ...patch, description: e.target.value })}
        />
      </Field>
      {dirty && (
        <div className="col-span-full flex items-center justify-end gap-2">
          <Button variant="ghost" disabled={save.isPending} onClick={() => onPatch({})}>
            Descartar
          </Button>
          <Button type="submit" variant="default" disabled={save.isPending}>
            Salvar
          </Button>
        </div>
      )}
    </form>
  );
}

/** The vault checks the bytes against the hash before it writes the copy. */
function ExportAction({ evidence, sha256 }: { evidence: EvidenceView; sha256: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (await ipc.exportBlob(sha256, exportName(evidence))) toast.show("Arquivo exportado. O hash confere.");
    } catch (e) {
      setError(vaultMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Button disabled={busy} onClick={() => void run()}>
        <Download /> Verificar e exportar
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function Provenance({ evidence: ev }: { evidence: EvidenceView }) {
  const rate = useAction(
    ({ sourceId, value }: { sourceId: string; value: Reliability }) =>
      setSourceReliability(userCtx(), sourceId, value),
    { error: "Não foi possível avaliar a fonte. A avaliação continua como estava." },
  );
  return (
    <section className="flex flex-col gap-1">
      <SectionHeader title="Proveniência" />
      <dl className="pt-1">
        {ev.url && (
          <Row label="URL">
            <CopyValue value={ev.url} label="URL" />
          </Row>
        )}
        {ev.final_url && ev.final_url !== ev.url && (
          <Row label="URL final">
            <CopyValue value={ev.final_url} label="URL final" />
          </Row>
        )}
        {ev.source_id && (
          <Row label="Fonte">
            <span className="selectable font-mono text-xs break-all">{ev.source_name}</span>
            <Select
              value={ev.source_reliability}
              onValueChange={(value) => ev.source_id && rate.mutate({ sourceId: ev.source_id, value })}
              options={RELIABILITY_OPTIONS}
              aria-label="Confiabilidade da fonte"
              disabled={rate.isPending}
              className="mt-1 h-7"
            />
            <span className="mt-1 block text-xs text-faint-foreground">Vale para toda evidência desta fonte.</span>
          </Row>
        )}
        <Row label="Coletada">
          <span className="tabular">{formatDateTime(ev.collected_at)}</span> por {actorLabel(ev.collector)}
        </Row>
        <Row label="Publicada">
          <span className="tabular">{formatDate(ev.published_at)}</span>
        </Row>
        {ev.tool && (
          <Row label="Ferramenta">
            <span className="selectable">{[ev.tool, ev.tool_version].filter(Boolean).join(" ")}</span>
          </Row>
        )}
        {ev.origin !== "user" && (
          <Row label="Origem">
            <OriginBadge origin={ev.origin} />
          </Row>
        )}
        {ev.filename && (
          <Row label="Arquivo">
            <span className="selectable font-mono text-xs break-all">{ev.filename}</span>
          </Row>
        )}
        {ev.sha256 && (
          <>
            <Row label="Formato">
              {ev.mime ?? "desconhecido"} · <span className="tabular">{formatBytes(ev.size)}</span>
            </Row>
            <Row label="SHA-256">
              <CopyValue value={ev.sha256} label="SHA-256" />
            </Row>
          </>
        )}
      </dl>
      {ev.sha256 && <ExportAction evidence={ev} sha256={ev.sha256} />}
    </section>
  );
}

function LinkedEntities({ evidence }: { evidence: EvidenceView }) {
  const [adding, setAdding] = useState(false);
  const locked = !!evidence.deleted_at;
  const { data, error } = useDb(
    ["evidence-detail-entities", evidence.id],
    (db) => evidenceEntities(db, evidence.id),
    ["evidence_entity", "entity"],
  );
  const link = useAction((entityId: string) => linkEvidenceEntity(userCtx(), evidence.id, entityId), {
    error: "Não foi possível ligar a entidade. Nada mudou.",
  });
  const unlink = useAction((entityId: string) => unlinkEvidenceEntity(userCtx(), evidence.id, entityId), {
    error: "Não foi possível desligar a entidade. A ligação continua.",
  });
  return (
    <section className="flex flex-col gap-1">
      <SectionHeader
        title="Entidades ligadas"
        count={data?.length}
        actions={
          !locked &&
          data && (
            <Popover open={adding} onOpenChange={setAdding}>
              <PopoverTrigger render={<Button size="xs" variant="ghost" />}>
                <Plus /> Ligar
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[340px] max-w-[calc(100vw-2rem)] p-0">
                <EntitySearchList
                  excludeIds={data.map((e) => e.id)}
                  onPick={(e) => {
                    setAdding(false);
                    link.mutate(e.id);
                  }}
                />
              </PopoverContent>
            </Popover>
          )
        }
      />
      {!data ? (
        error ? (
          <ReadError title="Não foi possível ler as entidades ligadas" error={error} className="py-4" />
        ) : (
          <Spinner className="my-1" />
        )
      ) : data.length === 0 ? (
        <p className="py-1 text-sm text-muted-foreground">Nenhuma entidade ligada.</p>
      ) : (
        <ul className="flex flex-col py-1">
          {data.map((e) => (
            <li key={e.id} className="flex min-h-7 items-center gap-1">
              <span className="flex min-w-0 flex-1">
                <EntityChip id={e.id} type={e.type as EntityType} label={e.label} />
              </span>
              {!locked && (
                <Tip content="Desligar">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Desligar ${e.label}`}
                    disabled={unlink.isPending}
                    onClick={() => unlink.mutate(e.id)}
                  >
                    <Unlink />
                  </Button>
                </Tip>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const useUses = (id: string) =>
  useDb(["evidence-uses", id], (db) => citationsOfEvidence(db, id), [
    "citation",
    "attribute",
    "relation",
    "entity",
    "note",
    "investigation",
    "match_judgement",
  ]);

function Uses({ id }: { id: string }) {
  const { data: uses, error } = useUses(id);
  if (!uses) {
    return error ? <ReadError title="Não foi possível ler as citações" error={error} /> : <Spinner />;
  }
  if (uses.length === 0) {
    return (
      <EmptyState
        title="Ainda não foi citada"
        description="Abra uma afirmação, nota ou entidade e use Citar para dizer se esta evidência apoia ou contradiz."
      />
    );
  }
  return (
    <ul className="flex flex-col">
      {uses.map((use) => {
        const { label, href } = citedTarget(use);
        const text = <span className={cn("break-words", use.retracted_at && "line-through")}>{label}</span>;
        const meta = [
          STANCE_LABEL[use.stance],
          use.locator,
          use.retracted_at && "afirmação retratada",
          use.created_by !== "user" && `citada por: ${actorLabel(use.created_by)}`,
        ].filter(Boolean);
        return (
          <li key={use.id} className="flex flex-col gap-1 border-b border-border/60 py-2 text-sm last:border-b-0">
            {href ? (
              <Link
                to={href}
                className="self-start rounded-sm underline-offset-4 outline-none hover:underline focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
              >
                {text}
              </Link>
            ) : (
              <span className="text-muted-foreground">{text}</span>
            )}
            {use.quote && (
              <blockquote className="selectable border-l border-border-strong pl-2 break-words whitespace-pre-wrap text-muted-foreground">
                {use.quote}
              </blockquote>
            )}
            <p className="text-xs text-faint-foreground">{meta.join(" · ")}</p>
          </li>
        );
      })}
    </ul>
  );
}

function History({ id }: { id: string }) {
  const { data, error } = useDb(["evidence-history", id], (db) => evidenceHistory(db, id), ["audit_log"]);
  if (data) return <AuditList entries={data} />;
  return error ? <ReadError title="Não foi possível ler o histórico" error={error} /> : <Spinner />;
}

function ActionsMenu({ evidence }: { evidence: EvidenceView }) {
  const { data: investigations = [] } = useInvestigations();
  const add = useAction((invId: string) => addEvidenceToInvestigation(userCtx(), invId, [evidence.id]), {
    success: "Evidência adicionada à investigação",
    error: "Não foi possível adicionar à investigação. Nada mudou.",
  });
  const remove = useAction(
    async () => {
      const n = evidence.citation_count;
      const cited = n > 0 ? ` As citações (${n}) continuam onde estão.` : "";
      const ok = await confirmAction(
        "Excluir evidência",
        `"${evidence.title}" sai das listas e da busca.${cited} O arquivo fica no cofre e a exclusão pode ser desfeita.`,
        "Excluir",
      );
      if (ok) await deleteEvidence(userCtx(), evidence.id);
    },
    { error: "Não foi possível excluir. A evidência continua como estava." },
  );
  return (
    <DropdownMenu>
      <Tip content="Mais ações">
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Mais ações" />}>
          <MoreHorizontal />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" className="max-h-80 max-w-72 overflow-y-auto">
        {investigations.length > 0 && (
          <>
            <DropdownMenuLabel>Adicionar à investigação</DropdownMenuLabel>
            {investigations.map((i) => (
              <DropdownMenuItem key={i.id} onClick={() => add.mutate(i.id)}>
                <FolderPlus /> <span className="truncate">{i.title}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem destructive onClick={() => remove.mutate(undefined)}>
          <Trash2 /> Excluir
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DeletedNotice({ evidence }: { evidence: EvidenceView }) {
  const restore = useAction(() => restoreEvidence(userCtx(), evidence.id), {
    success: "Evidência restaurada",
    error: "Não foi possível restaurar. A evidência continua excluída.",
  });
  return (
    <div className="flex items-center gap-2 rounded-md bg-sunken px-3 py-2 text-sm">
      <p className="min-w-0 flex-1">Excluída em {formatDateTime(evidence.deleted_at)}.</p>
      <Button size="xs" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
        Restaurar
      </Button>
    </div>
  );
}

/** Mount it with a `key` per evidence. */
export function EvidenceDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: evidence, error } = useDb(["evidence-detail", id], (db) => getEvidence(db, id), [
    ...EVIDENCE_TABLES,
    "source",
    "citation",
  ]);
  const { data: uses } = useUses(id);
  const close = (
    <Tip content="Fechar">
      <Button variant="ghost" size="icon-sm" aria-label="Fechar detalhes" onClick={onClose}>
        <X />
      </Button>
    </Tip>
  );

  if (!evidence) {
    return (
      <>
        <div className="flex shrink-0 justify-end px-4 pt-3">{close}</div>
        {error ? (
          <ReadError title="Não foi possível ler a evidência" error={error} />
        ) : evidence === undefined ? (
          <Spinner className="mx-4" />
        ) : (
          <EmptyState title="Evidência não encontrada" />
        )}
      </>
    );
  }

  return (
    <>
      <header className="flex shrink-0 items-start gap-1 px-4 pt-3 pb-1">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold tracking-tight break-words">{evidence.title}</h2>
          <p className="text-xs text-muted-foreground">{EVIDENCE_KIND_LABEL[evidence.kind]}</p>
        </div>
        {!evidence.deleted_at && <ActionsMenu evidence={evidence} />}
        {close}
      </header>
      <Tabs defaultValue="details" className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTab value="details">Detalhes</TabsTab>
          <TabsTab value="uses">
            Citada em {uses && <span className="tabular text-faint-foreground">{uses.length}</span>}
          </TabsTab>
          <TabsTab value="history">Histórico</TabsTab>
        </TabsList>
        <TabsPanel value="details" className="@container overflow-y-auto">
          <div className="flex flex-col gap-4 p-4">
            {evidence.deleted_at && <DeletedNotice evidence={evidence} />}
            <div className="flex min-w-0 flex-col gap-2">
              <EvidenceViewer evidence={evidence} />
            </div>
            <EditForm evidence={evidence} />
            <Provenance evidence={evidence} />
            <LinkedEntities evidence={evidence} />
            {!evidence.deleted_at && <TagEditor itemType="evidence" itemId={evidence.id} />}
          </div>
        </TabsPanel>
        <TabsPanel value="uses" className="overflow-y-auto px-4 py-2">
          <Uses id={id} />
        </TabsPanel>
        <TabsPanel value="history" className="overflow-y-auto px-4 py-2">
          <History id={id} />
        </TabsPanel>
      </Tabs>
    </>
  );
}
