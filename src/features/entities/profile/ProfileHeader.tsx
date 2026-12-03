/** Who the profile is about: name, review, tags, investigations and the actions on the record. */
import { Link } from "react-router";
import { Check, Ellipsis, FolderPlus, GitCompareArrows, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { investigationHref } from "@/app/links";
import {
  ENTITY_TYPE_LABEL,
  entityName,
  MEMBER_ROLE_LABEL,
  type Entity,
  type EntityType,
  type MemberRole,
} from "@/domain/model";
import { deleteEntity, entityInvestigations, restoreEntity, reviewEntity } from "@/repo/entities";
import { confirmAction, quote } from "@/lib/confirm";
import { userCtx } from "@/lib/db";
import { cn, formatDateTime } from "@/lib/utils";
import { EntityAvatar } from "@/components/domain/entity-icon";
import { PageHeader } from "@/components/domain/page";
import { OriginBadge, ReviewBadge } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Tip } from "@/components/ui/tooltip";
import { TagEditor } from "@/features/entities/TagEditor";
import { IdentityGroup } from "@/features/review/IdentityGroup";
import { useProfile } from "./context";
import { textLink } from "./parts";

/** Types whose name is a selector, read character by character. */
const CODE_TYPES: EntityType[] = ["email", "phone", "domain", "url"];

function AddMenu() {
  const { entity, open } = useProfile();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button>
            <Plus /> Adicionar
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => open({ kind: "attribute" })}>Atributo</DropdownMenuItem>
        <DropdownMenuItem onClick={() => open({ kind: "relation" })}>Relação</DropdownMenuItem>
        {(entity.type === "person" || entity.type === "organization") && (
          <DropdownMenuItem onClick={() => open({ kind: "account" })}>Conta</DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RecordMenu() {
  const { entity, open } = useProfile();
  const remove = useAction(
    async () => {
      const ok = await confirmAction(
        "Excluir registro",
        `Excluir “${quote(entityName(entity))}”? O registro sai das listas e da busca, e você pode restaurá-lo depois.`,
        "Excluir",
      );
      if (ok) await deleteEntity(userCtx(), entity.id);
    },
    { error: "Não foi possível excluir" },
  );
  return (
    <DropdownMenu>
      <Tip content="Mais ações">
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon" aria-label="Mais ações">
              <Ellipsis />
            </Button>
          }
        />
      </Tip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => open({ kind: "entity" })}>
          <Pencil /> Editar
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => open({ kind: "investigation" })}>
          <FolderPlus /> Adicionar à investigação
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => open({ kind: "compare" })}>
          <GitCompareArrows /> Comparar identidade…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onClick={() => remove.mutate(undefined)}>
          <Trash2 /> Excluir
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DeletedNotice({ entity }: { entity: Entity }) {
  const restore = useAction(() => restoreEntity(userCtx(), entity.id), {
    success: "Registro restaurado",
    error: "Não foi possível restaurar",
  });
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md bg-sunken px-3 py-2 text-sm">
      <span className="min-w-48 flex-1">Excluído em {formatDateTime(entity.deleted_at)}. Nada foi apagado.</span>
      <Button size="sm" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
        <RotateCcw /> Restaurar
      </Button>
    </div>
  );
}

function ReviewNotice({ entity }: { entity: Entity }) {
  const review = useAction((state: "accepted" | "rejected") => reviewEntity(userCtx(), entity.id, state), {
    error: "Não foi possível registrar a revisão",
  });
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md bg-sunken px-3 py-2 text-sm">
      <span className="min-w-48 flex-1">
        {entity.review_state === "pending"
          ? "Este registro é uma proposta e aguarda a sua decisão."
          : "Proposta rejeitada. Você ainda pode aceitá-la."}
      </span>
      <Button size="sm" disabled={review.isPending} onClick={() => review.mutate("accepted")}>
        <Check /> Aceitar
      </Button>
      {entity.review_state === "pending" && (
        <Button size="sm" variant="ghost" disabled={review.isPending} onClick={() => review.mutate("rejected")}>
          <X /> Rejeitar
        </Button>
      )}
    </div>
  );
}

function Investigations({ entityId }: { entityId: string }) {
  const { data } = useDb(
    ["profile-investigations", entityId],
    (db) => entityInvestigations(db, entityId),
    ["investigation", "investigation_entity"],
  );
  if (!data || data.length === 0) return null;
  return (
    <ul aria-label="Investigações" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {data.map((i) => (
        <li key={i.id} className="flex max-w-full min-w-0 gap-1.5">
          <Link to={investigationHref(i.id)} className={cn(textLink, "truncate text-foreground")}>
            {i.title}
          </Link>
          <span className="shrink-0">{MEMBER_ROLE_LABEL[i.role as MemberRole] ?? i.role}</span>
        </li>
      ))}
    </ul>
  );
}

export function ProfileHeader() {
  const { entity, readOnly } = useProfile();
  return (
    <PageHeader
      className="border-b-0 px-4 sm:px-6"
      icon={<EntityAvatar type={entity.type} size="lg" />}
      title={
        <span
          className={cn("selectable", CODE_TYPES.includes(entity.type) && "font-mono text-base")}
          title={entityName(entity)}
        >
          {entityName(entity)}
        </span>
      }
      description={
        <div className="flex flex-wrap items-center gap-1.5">
          {ENTITY_TYPE_LABEL[entity.type]}
          <ReviewBadge state={entity.review_state} />
          <OriginBadge origin={entity.origin} />
        </div>
      }
      actions={
        !readOnly && (
          <>
            <AddMenu />
            <RecordMenu />
          </>
        )
      }
    >
      <div className="flex min-w-0 flex-col gap-2 pb-1">
        {entity.summary && (
          <p className="selectable max-w-prose text-sm break-words whitespace-pre-wrap text-muted-foreground">
            {entity.summary}
          </p>
        )}
        {readOnly ? (
          <DeletedNotice entity={entity} />
        ) : (
          <>
            {entity.review_state !== "accepted" && <ReviewNotice entity={entity} />}
            <TagEditor itemType="entity" itemId={entity.id} />
          </>
        )}
        <Investigations entityId={entity.id} />
        <IdentityGroup entityId={entity.id} />
      </div>
    </PageHeader>
  );
}
