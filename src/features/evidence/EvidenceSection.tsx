/** Evidence linked to an entity or to an investigation, with import and link actions. */
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { FilePlus2, Link2, Paperclip, Unlink } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { evidenceHref } from "@/app/links";
import { useUi } from "@/app/store";
import { EVIDENCE_KIND_LABEL } from "@/domain/model";
import { ENTITY_TABLES, getEntity } from "@/repo/entities";
import {
  EVIDENCE_TABLES,
  linkEvidenceEntity,
  listEvidence,
  unlinkEvidenceEntity,
  type EvidenceView,
} from "@/repo/evidence";
import { addEvidenceToInvestigation, removeEvidenceFromInvestigation } from "@/repo/investigations";
import { userCtx } from "@/lib/db";
import { formatDate } from "@/lib/utils";
import { DataTable, type Column } from "@/components/domain/data-table";
import { pickedEntity } from "@/components/domain/entity-picker";
import { EvidencePicker, type PickedEvidence } from "@/components/domain/evidence-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { EmptyState, ReadError, SectionHeader, Spinner } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { ImportDialog } from "./ImportDialog";

export interface EvidenceSectionProps {
  entityId?: string;
  investigationId?: string;
  /** The record is deleted: evidence is shown, not changed. */
  readOnly?: boolean;
}

type Scope = Omit<EvidenceSectionProps, "readOnly">;

const TABLES = [...EVIDENCE_TABLES, "evidence_entity", "investigation_evidence", "citation", "attribute", "relation"];
const rowKey = (e: EvidenceView) => e.id;

async function linkTo({ entityId, investigationId }: Scope, ids: string[]) {
  if (investigationId) return addEvidenceToInvestigation(userCtx(), investigationId, ids);
  if (entityId) for (const id of ids) await linkEvidenceEntity(userCtx(), id, entityId);
}

async function unlinkFrom({ entityId, investigationId }: Scope, id: string) {
  if (investigationId) return removeEvidenceFromInvestigation(userCtx(), investigationId, id);
  if (entityId) await unlinkEvidenceEntity(userCtx(), id, entityId);
}

function LinkForm({ scope, linkedIds, onDone }: { scope: Scope; linkedIds: string[]; onDone: () => void }) {
  const [picked, setPicked] = useState<PickedEvidence[]>([]);
  const fresh = picked.filter((p) => !linkedIds.includes(p.id));
  const link = useAction(() => linkTo(scope, fresh.map((p) => p.id)), {
    error: "Não foi possível ligar todas. As que já foram ligadas continuam ligadas.",
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (fresh.length > 0) link.mutate(undefined, { onSuccess: onDone });
  };
  return (
    <form
      className="contents"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        e.currentTarget.requestSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Ligar evidência</DialogTitle>
        <DialogDescription>
          {scope.investigationId
            ? "Acrescenta à investigação evidências que já estão na base."
            : "Liga à entidade evidências que já estão na base. Ligar não afirma nada."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <Field
          label="Evidências"
          hint={fresh.length < picked.length ? "As que já estão ligadas continuam como estão." : undefined}
        >
          <EvidencePicker value={picked} onChange={setPicked} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
        <Button type="submit" variant="default" disabled={fresh.length === 0 || link.isPending}>
          Ligar
        </Button>
      </DialogFooter>
    </form>
  );
}

function ScopedImport({
  scope: { entityId, investigationId },
  open,
  onOpenChange,
}: {
  scope: Scope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const active = useUi((s) => s.investigationId);
  const { data: entity } = useDb(
    ["evidence-import-entity", entityId],
    async (db) => (entityId ? await getEntity(db, entityId) : null),
    ENTITY_TABLES,
    { enabled: !!entityId },
  );
  return (
    <ImportDialog
      open={open && (!entityId || entity !== undefined)}
      onOpenChange={onOpenChange}
      entities={entity ? [pickedEntity(entity)] : []}
      investigationId={investigationId ?? active}
    />
  );
}

export function EvidenceSection({ entityId, investigationId, readOnly = false }: EvidenceSectionProps) {
  const scope = { entityId, investigationId };
  const navigate = useNavigate();
  const select = useUi((s) => s.select);
  const selection = useUi((s) => s.selection);
  const [dialog, setDialog] = useState<"link" | "import" | null>(null);
  const { data, error } = useDb(
    ["evidence-section", entityId ?? null, investigationId ?? null],
    (db) => listEvidence(db, scope),
    TABLES,
  );
  const unlink = useAction((id: string) => unlinkFrom(scope, id), {
    error: "Não foi possível desligar. A ligação continua.",
  });

  if (!data) {
    if (!error) return <Spinner className="m-4" />;
    return <ReadError title="Não foi possível ler as evidências" error={error} />;
  }

  const unlinkLabel = investigationId ? "Tirar da investigação" : "Desligar da entidade";
  const columns: Column<EvidenceView>[] = [
    {
      id: "title",
      header: "Título",
      cell: (e) => <span title={e.title}>{e.title}</span>,
      sort: (e) => e.title,
      className: "w-full max-w-0",
    },
    {
      id: "kind",
      header: "Tipo",
      cell: (e) => <span className="text-muted-foreground">{EVIDENCE_KIND_LABEL[e.kind]}</span>,
      sort: (e) => EVIDENCE_KIND_LABEL[e.kind],
      width: "9.5rem",
    },
    {
      id: "collected",
      header: "Coleta",
      cell: (e) => <span className="tabular text-muted-foreground">{formatDate(e.collected_at)}</span>,
      sort: (e) => e.collected_at,
      width: "6.5rem",
    },
    {
      id: "unlink",
      header: <span className="sr-only">Ações</span>,
      // Evidence that is only cited has no link to undo.
      cell: (e) =>
        e.linked === 0 ? (
          <span className="text-xs text-faint-foreground">Citada</span>
        ) : (
          !readOnly && (
            <Tip content={unlinkLabel}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${unlinkLabel}: ${e.title}`}
                disabled={unlink.isPending}
                onClick={() => unlink.mutate(e.id)}
              >
                <Unlink />
              </Button>
            </Tip>
          )
        ),
      width: "4rem",
      align: "right",
    },
  ];
  const actions = !readOnly && (
    <>
      <Button size="xs" onClick={() => setDialog("link")}>
        <Link2 /> Ligar existente
      </Button>
      <Button size="xs" onClick={() => setDialog("import")}>
        <FilePlus2 /> Importar
      </Button>
    </>
  );

  return (
    <section className="flex min-w-0 flex-col">
      <SectionHeader title="Evidências" count={data.length} actions={data.length > 0 && actions} />
      {data.length === 0 ? (
        <EmptyState
          icon={<Paperclip />}
          title="Nenhuma evidência ligada"
          description="Aqui ficam capturas, documentos e páginas, cada um com o hash e a data de coleta."
          action={actions && <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>}
        />
      ) : (
        <DataTable
          aria-label="Evidências ligadas"
          className="[&_:is(td,th):first-child]:pl-2 [&_:is(td,th):last-child]:pr-2"
          rows={data}
          columns={columns}
          rowKey={rowKey}
          selectedKey={selection?.kind === "evidence" ? selection.id : null}
          onSelect={(e) => select({ kind: "evidence", id: e.id })}
          onOpen={(e) => void navigate(evidenceHref(e.id))}
          initialSort={{ id: "collected", desc: true }}
        />
      )}
      <Dialog open={dialog === "link"} onOpenChange={(open) => setDialog(open ? "link" : null)}>
        <DialogContent size="sm">
          <LinkForm scope={scope} linkedIds={data.filter((e) => e.linked !== 0).map((e) => e.id)} onDone={() => setDialog(null)} />
        </DialogContent>
      </Dialog>
      <ScopedImport
        scope={scope}
        open={dialog === "import"}
        onOpenChange={(open) => setDialog(open ? "import" : null)}
      />
    </section>
  );
}
