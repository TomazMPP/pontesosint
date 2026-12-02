import { useAction, useDb } from "@/app/query";
import { investigationHref } from "@/app/links";
import type { SqlDriver } from "@/lib/db/driver";
import { INVESTIGATION_STATUS_LABEL, MEMBER_ROLE_LABEL, MEMBER_ROLES, type Entity } from "@/domain/model";
import { listEntities } from "@/repo/entities";
import {
  getInvestigationSummary,
  INVESTIGATION_SUMMARY_TABLES,
  memberRoles,
  restoreInvestigation,
} from "@/repo/investigations";
import { userCtx } from "@/lib/db";
import { formatDateTime } from "@/lib/utils";
import { EntityChip } from "@/components/domain/entity-chip";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/misc";
import { TagEditor } from "@/features/entities/TagEditor";
import { Notice, PanelBody, PanelLink, PanelMissing, PanelPending, Row } from "./parts";

/** Members listed per role; the investigation itself has the full list. */
const PER_ROLE = 8;

async function load(db: SqlDriver, id: string) {
  const summary = await getInvestigationSummary(db, id);
  if (!summary) return null;
  const [members, roles] = await Promise.all([listEntities(db, { investigationId: id }), memberRoles(db, id)]);
  const groups = MEMBER_ROLES.map((role) => ({ role, members: members.filter((m) => roles.get(m.id) === role) }));
  return { summary, groups: groups.filter((g) => g.members.length > 0) };
}

function RoleGroup({ title, members }: { title: string; members: Entity[] }) {
  return (
    <section>
      <SectionHeader title={title} count={members.length} />
      <ul className="-ml-1 flex flex-col py-1">
        {members.slice(0, PER_ROLE).map((m) => (
          <li key={m.id} className="flex min-w-0">
            <EntityChip id={m.id} type={m.type} label={m.label} />
          </li>
        ))}
      </ul>
      {members.length > PER_ROLE && (
        <p className="text-xs text-faint-foreground">e mais {members.length - PER_ROLE}</p>
      )}
    </section>
  );
}

export function InvestigationDetails({ id }: { id: string }) {
  const { data, error } = useDb(
    ["inspector", "investigation", id],
    (db) => load(db, id),
    INVESTIGATION_SUMMARY_TABLES,
  );
  const restore = useAction(() => restoreInvestigation(userCtx(), id), {
    success: "Investigação restaurada",
    error: "Não foi possível restaurar a investigação",
  });
  if (data === undefined) return <PanelPending error={error} />;
  if (!data) return <PanelMissing title="Investigação não encontrada" />;
  const { summary: inv, groups } = data;
  return (
    <PanelBody>
      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold break-words">{inv.title}</p>
        <p className="text-xs text-muted-foreground">{INVESTIGATION_STATUS_LABEL[inv.status]}</p>
      </div>
      {inv.deleted_at && (
        <Notice
          title={`Excluída em ${formatDateTime(inv.deleted_at)}`}
          action={
            <Button size="xs" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
              Restaurar
            </Button>
          }
        />
      )}
      <PanelLink to={investigationHref(inv.id)}>Abrir investigação</PanelLink>
      {inv.purpose && <p className="selectable text-sm break-words whitespace-pre-wrap">{inv.purpose}</p>}
      {inv.summary && (
        <p className="selectable text-sm break-words whitespace-pre-wrap text-muted-foreground">{inv.summary}</p>
      )}
      <dl>
        <Row label="Entidades">
          <span className="tabular">{inv.entity_count}</span>
        </Row>
        <Row label="Pessoas">
          <span className="tabular">{inv.person_count}</span>
        </Row>
        <Row label="Evidências">
          <span className="tabular">{inv.evidence_count}</span>
        </Row>
        <Row label="Notas">
          <span className="tabular">{inv.note_count}</span>
        </Row>
        <Row label="Criada">
          <span className="tabular">{formatDateTime(inv.created_at)}</span>
        </Row>
        <Row label="Alterada">
          <span className="tabular">{formatDateTime(inv.updated_at)}</span>
        </Row>
      </dl>
      {!inv.deleted_at && <TagEditor itemType="investigation" itemId={inv.id} />}
      {groups.map((g) => (
        <RoleGroup key={g.role} title={MEMBER_ROLE_LABEL[g.role]} members={g.members} />
      ))}
    </PanelBody>
  );
}
