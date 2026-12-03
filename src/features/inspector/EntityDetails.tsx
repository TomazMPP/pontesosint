import { Link } from "react-router";
import { useAction, useDb } from "@/app/query";
import { entityHref, investigationHref } from "@/app/links";
import { useUi } from "@/app/store";
import type { SqlDriver } from "@/lib/db/driver";
import {
  ENTITY_TYPE_LABEL,
  entityName,
  MEMBER_ROLE_LABEL,
  propLabel,
  relationLabel,
  type Attribute,
  type MemberRole,
} from "@/domain/model";
import { ENTITY_TABLES, entityInvestigations, getEntity, restoreEntity, reviewEntity } from "@/repo/entities";
import { ATTRIBUTE_TABLES, listAttributes, listRelations, RELATION_TABLES, type RelationView } from "@/repo/statements";
import { userCtx } from "@/lib/db";
import { cn, formatDateTime } from "@/lib/utils";
import { EntityChip } from "@/components/domain/entity-chip";
import { EntityAvatar } from "@/components/domain/entity-icon";
import { OriginBadge, ReviewBadge, StatusBadge } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/misc";
import { TagEditor } from "@/features/entities/TagEditor";
import { otherName } from "@/features/entities/profile/statement";
import { AttributeValue, Notice, PanelBody, PanelLink, PanelMissing, PanelPending, ReviewActions } from "./parts";
import { citationCounts } from "./queries";

/** Statements listed here; the profile has all of them. */
const LIMIT = 12;

const TABLES = [
  ...new Set([
    ...ENTITY_TABLES,
    ...ATTRIBUTE_TABLES,
    ...RELATION_TABLES,
    "citation",
    "investigation",
    "investigation_entity",
  ]),
];

async function load(db: SqlDriver, id: string) {
  const entity = await getEntity(db, id);
  if (!entity) return null;
  const [allAttributes, allRelations, investigations] = await Promise.all([
    listAttributes(db, id),
    listRelations(db, id),
    entityInvestigations(db, id),
  ]);
  const attributes = allAttributes.filter((a) => a.review_state !== "rejected");
  const relations = allRelations.filter((r) => r.review_state !== "rejected");
  const citations = await citationCounts(
    db,
    "attribute",
    attributes.slice(0, LIMIT).map((a) => a.id),
  );
  return { entity, attributes, relations, investigations, citations };
}

const rowButton =
  "min-w-0 rounded-sm px-1 text-left outline-none hover:bg-accent focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]";

const more = (total: number) =>
  total > LIMIT && <p className="text-xs text-faint-foreground">e mais {total - LIMIT} no perfil</p>;

function AttributeRow({ attr, citations }: { attr: Attribute; citations: number }) {
  const select = useUi((s) => s.select);
  return (
    <li>
      <button
        type="button"
        onClick={() => select({ kind: "attribute", id: attr.id })}
        className={cn(rowButton, "-mx-1 grid w-[calc(100%+0.5rem)] grid-cols-[96px_1fr_auto] gap-2 py-1 text-sm")}
      >
        <span className="truncate text-muted-foreground">{propLabel(attr.prop)}</span>
        <span className="flex min-w-0 items-baseline gap-1.5">
          <StatusBadge status={attr.status} compact />
          <AttributeValue attr={attr} className={cn(attr.rank === "deprecated" && "text-muted-foreground")} />
          <ReviewBadge state={attr.review_state} />
        </span>
        <span className="tabular text-xs text-faint-foreground" title="Evidências citadas">
          {citations}
          <span className="sr-only">{citations === 1 ? " evidência citada" : " evidências citadas"}</span>
        </span>
      </button>
    </li>
  );
}

function RelationRow({ rel }: { rel: RelationView }) {
  const select = useUi((s) => s.select);
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-1.5 py-0.5 text-sm">
      <StatusBadge status={rel.status} compact />
      <button
        type="button"
        onClick={() => select({ kind: "relation", id: rel.id })}
        className={cn(rowButton, "text-muted-foreground hover:text-foreground")}
      >
        {relationLabel(rel.type, rel.direction === "in")}
      </button>
      <EntityChip id={rel.other_id} type={rel.other_type} label={otherName(rel)} />
      <ReviewBadge state={rel.review_state} />
    </li>
  );
}

export function EntityDetails({ id }: { id: string }) {
  const { data, error } = useDb(["inspector", "entity", id], (db) => load(db, id), TABLES);
  const review = useAction((state: "accepted" | "rejected") => reviewEntity(userCtx(), id, state), {
    error: "Não foi possível registrar a revisão",
  });
  const restore = useAction(() => restoreEntity(userCtx(), id), {
    success: "Entidade restaurada",
    error: "Não foi possível restaurar a entidade",
  });
  if (data === undefined) return <PanelPending error={error} />;
  if (!data) return <PanelMissing title="Entidade não encontrada" />;
  const { entity, attributes, relations, investigations, citations } = data;
  return (
    <PanelBody>
      <div className="flex items-start gap-3">
        <EntityAvatar type={entity.type} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="selectable text-base font-semibold break-words">{entityName(entity)}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {ENTITY_TYPE_LABEL[entity.type]}
            <OriginBadge origin={entity.origin} />
            <ReviewBadge state={entity.review_state} />
          </div>
        </div>
      </div>
      {entity.deleted_at ? (
        <Notice
          title={`Excluída em ${formatDateTime(entity.deleted_at)}`}
          action={
            <Button size="xs" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
              Restaurar
            </Button>
          }
        />
      ) : (
        <>
          <ReviewActions
            state={entity.review_state}
            busy={review.isPending}
            onReview={(state) => review.mutate(state)}
          />
          <PanelLink to={entityHref(entity.id)}>Abrir perfil</PanelLink>
        </>
      )}
      {entity.summary && <p className="selectable text-sm break-words text-muted-foreground">{entity.summary}</p>}
      {!entity.deleted_at && <TagEditor itemType="entity" itemId={entity.id} />}
      {attributes.length > 0 && (
        <section>
          <SectionHeader title="Atributos" count={attributes.length} />
          <ul className="py-1">
            {attributes.slice(0, LIMIT).map((a) => (
              <AttributeRow key={a.id} attr={a} citations={citations.get(a.id) ?? 0} />
            ))}
          </ul>
          {more(attributes.length)}
        </section>
      )}
      {relations.length > 0 && (
        <section>
          <SectionHeader title="Relações" count={relations.length} />
          <ul className="py-1">
            {relations.slice(0, LIMIT).map((r) => (
              <RelationRow key={r.id} rel={r} />
            ))}
          </ul>
          {more(relations.length)}
        </section>
      )}
      {investigations.length > 0 && (
        <section>
          <SectionHeader title="Investigações" count={investigations.length} />
          <ul className="py-1">
            {investigations.map((i) => (
              <li key={i.id} className="flex min-w-0 items-baseline gap-2 py-0.5 text-sm">
                <Link to={investigationHref(i.id)} className="min-w-0 truncate underline-offset-4 hover:underline">
                  {i.title}
                </Link>
                <span className="ml-auto shrink-0 text-xs text-faint-foreground">
                  {MEMBER_ROLE_LABEL[i.role as MemberRole]}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-xs text-faint-foreground">Alterada em {formatDateTime(entity.updated_at)}</p>
    </PanelBody>
  );
}
