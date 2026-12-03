/** One investigation: overview, members, notes, evidence and activity. */
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Archive, Check, Ellipsis, FolderOutput, FolderSearch, Pencil, Trash2 } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { AuditList } from "@/components/domain/audit-list";
import { Page, PageHeader } from "@/components/domain/page";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { EmptyState, ReadError, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { INVESTIGATION_STATUS_LABEL, INVESTIGATION_STATUSES, type Investigation } from "@/domain/model";
import { EvidenceSection } from "@/features/evidence/EvidenceSection";
import { NotesSection } from "@/features/notes/NotesSection";
import { confirmAction, quote } from "@/lib/confirm";
import { userCtx } from "@/lib/db";
import { emitTablesChanged } from "@/lib/db/events";
import { ipc } from "@/lib/ipc";
import { formatDateTime } from "@/lib/utils";
import { investigationHistory } from "@/repo/audit";
import {
  deleteInvestigation,
  getInvestigationSummary,
  INVESTIGATION_SUMMARY_TABLES,
  restoreInvestigation,
  updateInvestigation,
  type InvestigationPatch,
  type InvestigationSummary,
} from "@/repo/investigations";
import { isOpen } from "./filter";
import { InvestigationDialog } from "./InvestigationDialog";
import { MembersTab } from "./MembersTab";
import { OverviewTab, type InvestigationTab } from "./OverviewTab";

const TABS: { id: InvestigationTab; label: string; count?: (i: InvestigationSummary) => number }[] = [
  { id: "overview", label: "Visão geral" },
  { id: "members", label: "Membros", count: (i) => i.entity_count },
  { id: "notes", label: "Notas", count: (i) => i.note_count },
  { id: "evidence", label: "Evidências", count: (i) => i.evidence_count },
  { id: "activity", label: "Atividade" },
];

const STATUS_OPTIONS = INVESTIGATION_STATUSES.map((value) => ({ value, label: INVESTIGATION_STATUS_LABEL[value] }));

export function InvestigationPage() {
  const { id = "" } = useParams();
  const { data, error } = useDb(
    ["investigation-page", id, "summary"],
    (db) => getInvestigationSummary(db, id),
    INVESTIGATION_SUMMARY_TABLES,
  );
  if (data === undefined && !error) return <Spinner className="mx-6 my-5" />;
  if (!data) return <UnknownInvestigation error={error} />;
  if (data.deleted_at) return <DeletedInvestigation investigation={data} />;
  return <OpenInvestigation key={id} investigation={data} />;
}

const BackLink = () => (
  <Link to="/investigations" className={buttonVariants()}>
    Ver investigações
  </Link>
);

function UnknownInvestigation({ error }: { error: Error | null }) {
  return (
    <Page>
      <PageHeader title="Investigação" />
      <EmptyState
        icon={<FolderSearch />}
        title={error ? "Não foi possível ler a investigação" : "Investigação não encontrada"}
        description={
          error
            ? `Nada foi alterado. ${error.message}`
            : "O endereço não corresponde a nenhuma investigação deste banco."
        }
        action={<BackLink />}
      />
    </Page>
  );
}

function DeletedInvestigation({ investigation }: { investigation: Investigation }) {
  const restore = useAction(() => restoreInvestigation(userCtx(), investigation.id), {
    success: "Investigação restaurada",
  });
  return (
    <Page>
      <PageHeader title={investigation.title} />
      <EmptyState
        icon={<Trash2 />}
        title="Investigação excluída"
        description={`Excluída em ${formatDateTime(investigation.deleted_at)}. Membros, notas e evidências foram mantidos e voltam com ela.`}
        action={
          <div className="flex items-center gap-2">
            <Button variant="default" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
              Restaurar
            </Button>
            <BackLink />
          </div>
        }
      />
    </Page>
  );
}

function OpenInvestigation({ investigation }: { investigation: InvestigationSummary }) {
  const { id } = investigation;
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get("tab"))?.id ?? "overview";
  const setTab = (next: InvestigationTab) => setParams(next === "overview" ? {} : { tab: next }, { replace: true });

  const { data: history, error: historyError } = useDb(
    ["investigation-page", id, "history"],
    (db) => investigationHistory(db, id),
    ["audit_log"],
  );

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as InvestigationTab)}
      className="flex h-full min-h-0 flex-col"
    >
      <Header investigation={investigation} />
      <TabsPanel value="overview" className="overflow-auto">
        <OverviewTab investigation={investigation} history={history} historyError={historyError} onTab={setTab} />
      </TabsPanel>
      <TabsPanel value="members">
        <MembersTab investigationId={id} />
      </TabsPanel>
      <TabsPanel value="notes" className="overflow-auto px-6 py-4">
        <NotesSection investigationId={id} focusNoteId={params.get("note")} />
      </TabsPanel>
      <TabsPanel value="evidence" className="overflow-auto px-6 py-4">
        <EvidenceSection investigationId={id} />
      </TabsPanel>
      <TabsPanel value="activity" className="overflow-auto px-6 py-3">
        {history ? (
          <AuditList entries={history} className="max-w-3xl" />
        ) : historyError ? (
          <ReadError title="Não foi possível ler a atividade" error={historyError} />
        ) : (
          <Spinner />
        )}
      </TabsPanel>
    </Tabs>
  );
}

function Header({ investigation }: { investigation: InvestigationSummary }) {
  const { id, status } = investigation;
  const activeId = useUi((s) => s.investigationId);
  const setInvestigation = useUi((s) => s.setInvestigation);
  const [editing, setEditing] = useState(false);

  // New records go to the active investigation: one that is closed or gone must not keep receiving them.
  const leave = () => {
    if (useUi.getState().investigationId === id) setInvestigation(null);
  };
  const update = useAction(
    async (patch: InvestigationPatch) => {
      await updateInvestigation(userCtx(), id, patch);
      if (patch.status && !isOpen(patch.status)) leave();
    },
    { error: "Não foi possível alterar a investigação" },
  );
  const exportFolder = useAction(
    async () => {
      const out = await ipc.exportInvestigation(id);
      if (!out) return;
      emitTablesChanged(["audit_log"]);
      const missing =
        out.missing === 0
          ? ""
          : out.missing === 1
            ? " Um arquivo ficou de fora: não está no cofre ou mudou desde a coleta."
            : ` ${out.missing} arquivos ficaram de fora: não estão no cofre ou mudaram desde a coleta.`;
      toast.show("Investigação exportada", `${out.path}.${missing}`);
    },
    { error: "Não foi possível exportar a investigação" },
  );
  const remove = useAction(
    async () => {
      const ok = await confirmAction(
        "Excluir investigação",
        `Excluir “${quote(investigation.title)}”? Você pode restaurá-la depois. As entidades continuam na base global.`,
        "Excluir",
      );
      if (!ok) return;
      await deleteInvestigation(userCtx(), id);
      leave();
    },
    { error: "Não foi possível excluir a investigação" },
  );

  return (
    <>
      <PageHeader
        title={investigation.title}
        description={
          <div className="flex min-h-7 flex-wrap items-center gap-2 pt-1">
            <Select
              value={status}
              onValueChange={(next) => update.mutate({ status: next })}
              options={STATUS_OPTIONS}
              disabled={update.isPending}
              aria-label="Status da investigação"
              className="h-7 w-32"
            />
            {activeId === id ? (
              <span className="inline-flex items-center gap-1 text-xs">
                <Check className="size-3" /> Em uso na barra lateral
              </span>
            ) : (
              isOpen(status) && (
                <Tip content="Novas entidades, notas e evidências entram nesta investigação">
                  <Button variant="ghost" onClick={() => setInvestigation(id)}>
                    Tornar ativa
                  </Button>
                </Tip>
              )
            )}
          </div>
        }
        actions={
          <>
            <Tip content="Editar">
              <Button size="icon" variant="ghost" aria-label="Editar investigação" onClick={() => setEditing(true)}>
                <Pencil />
              </Button>
            </Tip>
            <DropdownMenu>
              <Tip content="Mais ações">
                <DropdownMenuTrigger
                  aria-label="Mais ações"
                  className={buttonVariants({ size: "icon", variant: "ghost" })}
                >
                  <Ellipsis />
                </DropdownMenuTrigger>
              </Tip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={exportFolder.isPending} onClick={() => exportFolder.mutate(undefined)}>
                  <FolderOutput /> Exportar pasta…
                </DropdownMenuItem>
                {status === "archived" ? (
                  <DropdownMenuItem onClick={() => update.mutate({ status: "active" })}>
                    <Archive /> Desarquivar
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onClick={() => update.mutate({ status: "archived" })}>
                    <Archive /> Arquivar
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive onClick={() => remove.mutate(undefined)}>
                  <Trash2 /> Excluir
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        {/* The list scrolls on narrow panels; the extra pixel keeps the indicator on the header's border. */}
        <div className="-mx-2 -mb-px overflow-x-auto pb-px [scrollbar-width:none]">
          <TabsList className="w-max border-b-0 px-0" aria-label="Seções da investigação">
            {TABS.map((t) => (
              <TabsTab key={t.id} value={t.id}>
                {t.label}
                {t.count && <span className="tabular text-xs text-faint-foreground">{t.count(investigation)}</span>}
              </TabsTab>
            ))}
          </TabsList>
        </div>
      </PageHeader>
      <InvestigationDialog
        open={editing}
        onOpenChange={setEditing}
        investigation={investigation}
        onSubmit={async (input) => {
          await updateInvestigation(userCtx(), id, input);
          setEditing(false);
        }}
      />
    </>
  );
}
