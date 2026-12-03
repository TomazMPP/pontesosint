/** Content of the tabs that list statements. */
import type { ReactNode } from "react";
import { Plus, Sparkles, Users } from "lucide-react";
import { useDb } from "@/app/query";
import { platformLabel } from "@/domain/model";
import { accountDetails, type AccountDetails } from "@/repo/statements";
import { AuditList } from "@/components/domain/audit-list";
import { Button } from "@/components/ui/button";
import { EmptyState, ReadError, SectionHeader, Spinner } from "@/components/ui/misc";
import { NotesSection } from "@/features/notes/NotesSection";
import { entityHistory } from "@/repo/audit";
import { cn } from "@/lib/utils";
import { useProfile, type ProfileDialog } from "./context";
import { fieldsOf, fieldText, idNote, type EntityField } from "./entity-fields";
import { DataRow } from "./parts";
import { groupByRelation, identitySections } from "./sections";
import { accountStatusLabel, isLive, type Statement } from "./statement";
import { StatementSection, type RowExtra } from "./StatementSection";

/** Relations listed in the summary; the tab has all of them. */
const SUMMARY_RELATIONS = 8;

const Stack = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-6">{children}</div>;

function AddButton({ dialog, label = "Adicionar" }: { dialog: ProfileDialog; label?: string }) {
  const { readOnly, open } = useProfile();
  if (readOnly) return null;
  return (
    <Button variant="ghost" size="xs" onClick={() => open(dialog)}>
      <Plus /> {label}
    </Button>
  );
}

// ------------------------------------------------------------------- summary

function shownField(field: EntityField, text: string): string {
  if (field.kind === "platform") return platformLabel(text);
  return field.kind === "account_status" ? accountStatusLabel(text) : text;
}

function IdNote() {
  const { entity } = useProfile();
  const note = idNote(entity.data);
  return note && <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>;
}

function EntityData() {
  const { entity } = useProfile();
  const rows = fieldsOf(entity.type).flatMap((field) => {
    const text = fieldText(field, entity.data);
    return text ? [{ field, text }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <section className="min-w-0">
      <SectionHeader title="Dados" />
      <dl className="py-1">
        {rows.map(({ field, text }) => (
          <DataRow key={field.key} label={field.label}>
            <span className={cn(field.kind === "code" && "font-mono text-xs break-all")}>{shownField(field, text)}</span>
            {field.key === "platform_id" && <IdNote />}
          </DataRow>
        ))}
      </dl>
    </section>
  );
}

export function SummaryTab({
  attributes,
  relations,
  onAllRelations,
}: {
  attributes: Statement[];
  relations: Statement[];
  onAllRelations: () => void;
}) {
  return (
    <Stack>
      <EntityData />
      <StatementSection
        title="Atributos"
        statements={attributes}
        empty="O que se afirma sobre este registro: cada valor com status, fonte e confiança."
        actions={<AddButton dialog={{ kind: "attribute" }} />}
      />
      <StatementSection
        title="Relações"
        statements={relations}
        limit={SUMMARY_RELATIONS}
        empty="Ligações com outras entidades, cada uma com status, fonte e confiança."
        actions={
          <>
            {relations.filter(isLive).length > SUMMARY_RELATIONS && (
              <Button variant="ghost" size="xs" onClick={onAllRelations}>
                Ver todas
              </Button>
            )}
            <AddButton dialog={{ kind: "relation" }} />
          </>
        }
      />
    </Stack>
  );
}

// ---------------------------------------------------------------- identities

function AccountDetail({ details: { data, statusClaim } }: { details: AccountDetails }) {
  const status = data.status ?? statusClaim;
  const codes = [
    data.handle && `@${data.handle}`,
    data.url,
    data.platform_id && `ID ${data.platform_id}`,
  ].filter(Boolean);
  return (
    <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      {codes.map((code) => (
        <span key={String(code)} className="selectable min-w-0 font-mono break-all">
          {code}
        </span>
      ))}
      <span>{status ? accountStatusLabel(String(status)) : "Situação desconhecida"}</span>
    </div>
  );
}

/** The account a statement links the entity to, when it is one of its own. */
const ownedAccount = (s: Statement) =>
  s.kind === "relation" && s.row.type === "owns_account" && s.row.direction === "out" ? s.row.other_id : null;

export function IdentitiesTab({ statements }: { statements: Statement[] }) {
  const { entity } = useProfile();
  const accountIds = statements.flatMap((s) => ownedAccount(s) ?? []);
  const { data: accounts } = useDb(
    ["profile-accounts", accountIds],
    (db) => accountDetails(db, accountIds),
    ["entity", "attribute"],
    { keepPrevious: true },
  );
  const extra = (s: Statement): RowExtra => {
    const details = accounts?.get(ownedAccount(s) ?? "");
    if (!details) return {};
    const { platform } = details.data;
    return {
      label: platform ? platformLabel(String(platform)) : undefined,
      // The row already names the platform; the account keeps its bare handle.
      value: platform && s.kind === "relation" ? s.row.other_label : undefined,
      detail: <AccountDetail details={details} />,
    };
  };
  return (
    <Stack>
      {identitySections(entity.type, statements).map((section) => (
        <StatementSection
          key={section.title}
          title={section.title}
          statements={section.statements}
          empty={section.empty}
          extra={extra}
          actions={
            <AddButton
              dialog={section.add}
              label={section.add.kind === "account" ? "Adicionar conta" : undefined}
            />
          }
        />
      ))}
    </Stack>
  );
}

// ------------------------------------------------------ networks and interests

export function NetworksTab({ statements }: { statements: Statement[] }) {
  const { readOnly, open } = useProfile();
  if (statements.length === 0) {
    return (
      <EmptyState
        icon={<Users />}
        title="Nenhuma pessoa ou organização ligada"
        description="Redes reúne família, amizades, trabalho e associações, agrupadas pelo tipo de relação."
        action={
          !readOnly && (
            <Button onClick={() => open({ kind: "relation" })}>
              <Plus /> Adicionar relação
            </Button>
          )
        }
      />
    );
  }
  return (
    <Stack>
      {groupByRelation(statements).map((group) => (
        <StatementSection
          key={group.title}
          title={group.title}
          statements={group.statements}
          empty="Nenhuma vale no momento."
        />
      ))}
    </Stack>
  );
}

export function InterestsTab({ statements }: { statements: Statement[] }) {
  const { readOnly, open } = useProfile();
  const add: ProfileDialog = { kind: "attribute", prop: "interest" };
  if (statements.length === 0) {
    return (
      <EmptyState
        icon={<Sparkles />}
        title="Nenhum interesse registrado"
        description="Temas, times, hobbies e causas que aparecem no que a pessoa publica, cada um com a sua fonte."
        action={
          !readOnly && (
            <Button onClick={() => open(add)}>
              <Plus /> Adicionar interesse
            </Button>
          )
        }
      />
    );
  }
  return (
    <StatementSection
      title="Interesses"
      statements={statements}
      empty="Nenhum vale no momento."
      actions={<AddButton dialog={add} />}
    />
  );
}

// ------------------------------------------------------------------ the others

export function RelationsTab({ relations }: { relations: Statement[] }) {
  return (
    <StatementSection
      title="Relações"
      statements={relations}
      empty="Ligações com outras entidades, cada uma com status, fonte e confiança."
      actions={<AddButton dialog={{ kind: "relation" }} />}
    />
  );
}

const HYPOTHESIS = ["hypothesis"] as const;

export function HypothesesTab({ statements, focusNoteId }: { statements: Statement[]; focusNoteId: string | null }) {
  const { entity, readOnly } = useProfile();
  return (
    <Stack>
      <NotesSection entityId={entity.id} kinds={HYPOTHESIS} focusNoteId={focusNoteId} readOnly={readOnly} />
      <StatementSection
        title="Afirmações em hipótese"
        statements={statements}
        empty="Atributos e relações registrados como hipótese, à espera de verificação."
      />
    </Stack>
  );
}

export function HistoryTab() {
  const { entity } = useProfile();
  const { data, error } = useDb(["profile-history", entity.id], (db) => entityHistory(db, entity.id), ["audit_log"]);
  if (error && !data) return <ReadError title="Não foi possível ler o histórico" error={error} />;
  return data ? <AuditList entries={data} className="max-w-3xl" /> : <Spinner />;
}
