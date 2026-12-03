/** Dense table of entities, shared by the lists and by the members of an investigation. */
import { useMemo, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { entityHref } from "@/app/links";
import { useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { DataTable, type Column } from "@/components/domain/data-table";
import { EntityAvatar } from "@/components/domain/entity-icon";
import { OriginBadge, ReviewBadge } from "@/components/domain/status";
import { Badge } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import {
  ENTITY_TYPE_LABEL,
  entityName,
  MEMBER_ROLE_LABEL,
  MEMBER_ROLES,
  type Entity,
  type MemberRole,
} from "@/domain/model";
import { cn, formatDateTime, formatRelative } from "@/lib/utils";
import { investigationCounts } from "@/repo/entities";
import { TAG_TABLES, tagsByItem, type Tag } from "@/repo/tags";
import { identifyingData, isSelector, ROLE_OPTIONS } from "./list-format";
import { useWidth } from "./list-width";

export interface EntityTableProps {
  entities: Entity[];
  /** Adds a role column, for the members of an investigation. */
  roles?: ReadonlyMap<string, MemberRole>;
  onRoleChange?: (entityId: string, role: MemberRole) => void;
  /** Hides the type column when every row has the same type. */
  hideType?: boolean;
  selection: ReadonlySet<string>;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  empty?: ReactNode;
  "aria-label"?: string;
}

/** Narrowest table, in pixels, that shows each column. The name is always there. */
const FROM = { type: 480, updated: 560, identity: 640, tags: 820, origin: 960, investigations: 1100 };

/** Of the role column, which is never hidden and leaves less room for the others. */
const ROLE_WIDTH = 152;

const NO_TAGS: ReadonlyMap<string, Tag[]> = new Map();
const NO_COUNTS: ReadonlyMap<string, number> = new Map();

const rowKey = (e: Entity) => e.id;
const rowClassName = (e: Entity) => (e.deleted_at ? "text-muted-foreground" : undefined);

export function EntityTable({
  entities,
  roles,
  onRoleChange,
  hideType,
  selection,
  onSelectionChange,
  empty,
  "aria-label": ariaLabel,
}: EntityTableProps) {
  const navigate = useNavigate();
  const select = useUi((s) => s.select);
  const selectedId = useUi((s) => (s.selection?.kind === "entity" ? s.selection.id : null));
  const [ref, width] = useWidth();
  const room = roles ? width - ROLE_WIDTH : width;

  const ids = useMemo(() => entities.map((e) => e.id), [entities]);
  const wide = room >= FROM.tags;
  const { data: tags = NO_TAGS } = useDb(
    ["entity-table", "tags", ids],
    (db) => tagsByItem(db, "entity", ids),
    TAG_TABLES,
    { enabled: wide, keepPrevious: true },
  );
  const { data: counts = NO_COUNTS } = useDb(
    ["entity-table", "investigations", ids],
    (db) => investigationCounts(db, ids),
    ["investigation_entity", "investigation"],
    { enabled: room >= FROM.investigations, keepPrevious: true },
  );

  const columns = useMemo(() => {
    const shows = (id: keyof typeof FROM) => room >= FROM[id];
    const out: Column<Entity>[] = [
      {
        id: "name",
        header: "Nome",
        className: "w-full max-w-0",
        sort: (e) => e.label,
        cell: (e) => <NameCell entity={e} withIdentity={!shows("identity")} />,
      },
    ];
    if (!hideType && shows("type")) {
      out.push({
        id: "type",
        header: "Tipo",
        width: "120px",
        sort: (e) => ENTITY_TYPE_LABEL[e.type],
        cell: (e) => <span className="text-muted-foreground">{ENTITY_TYPE_LABEL[e.type]}</span>,
      });
    }
    if (shows("identity")) {
      out.push({
        id: "identity",
        header: "Identificação",
        width: "220px",
        sort: (e) => identifyingData(e) || e.summary,
        cell: (e) => <IdentityCell entity={e} />,
      });
    }
    if (shows("tags")) {
      out.push({ id: "tags", header: "Tags", width: "160px", cell: (e) => <TagsCell tags={tags.get(e.id)} /> });
    }
    if (shows("origin")) {
      out.push({
        id: "origin",
        header: "Origem",
        width: "110px",
        sort: (e) => e.origin,
        cell: (e) =>
          e.origin === "user" ? <span className="text-muted-foreground">Você</span> : <OriginBadge origin={e.origin} />,
      });
    }
    if (shows("investigations")) {
      out.push({
        id: "investigations",
        header: "Investigações",
        width: "130px",
        align: "right",
        sort: (e) => counts.get(e.id) ?? 0,
        cell: (e) => <span className="tabular text-muted-foreground">{counts.get(e.id) ?? 0}</span>,
      });
    }
    if (roles) {
      out.push({
        id: "role",
        header: "Papel",
        width: `${ROLE_WIDTH}px`,
        sort: (e) => MEMBER_ROLES.indexOf(roles.get(e.id) ?? "reference"),
        cell: (e) => {
          const role = roles.get(e.id);
          if (!role) return null;
          if (!onRoleChange) return <span className="text-muted-foreground">{MEMBER_ROLE_LABEL[role]}</span>;
          return (
            <Select
              value={role}
              onValueChange={(v) => onRoleChange(e.id, v)}
              options={ROLE_OPTIONS}
              aria-label={`Papel de ${entityName(e)}`}
              className="h-7"
            />
          );
        },
      });
    }
    if (shows("updated")) {
      out.push({
        id: "updated",
        header: "Atualizado",
        width: "136px",
        align: "right",
        sort: (e) => e.updated_at,
        cell: (e) => (
          <time dateTime={e.updated_at} title={formatDateTime(e.updated_at)} className="tabular text-muted-foreground">
            {formatRelative(e.updated_at)}
          </time>
        ),
      });
    }
    return out;
  }, [room, hideType, roles, onRoleChange, tags, counts]);

  return (
    <div ref={ref} className="min-w-0">
      <DataTable
        aria-label={ariaLabel}
        rows={entities}
        columns={columns}
        rowKey={rowKey}
        rowClassName={rowClassName}
        onSelect={(e) => select({ kind: "entity", id: e.id })}
        onOpen={(e) => navigate(entityHref(e.id))}
        selectedKey={selectedId}
        selection={selection}
        onSelectionChange={onSelectionChange}
        empty={empty}
      />
    </div>
  );
}

function NameCell({ entity: e, withIdentity }: { entity: Entity; withIdentity: boolean }) {
  const identity = withIdentity ? identifyingData(e) : "";
  return (
    <span className="flex min-w-0 items-center gap-2">
      <EntityAvatar type={e.type} size="sm" />
      <span title={e.label} className={cn("truncate font-medium", isSelector(e.type) && "selectable font-mono text-xs")}>
        {e.label}
      </span>
      {identity && <span className="min-w-0 truncate font-mono text-xs text-faint-foreground">{identity}</span>}
      {e.deleted_at && <Badge variant="outline">Excluído</Badge>}
      <ReviewBadge state={e.review_state} />
    </span>
  );
}

function IdentityCell({ entity: e }: { entity: Entity }) {
  const identity = identifyingData(e);
  if (identity) {
    return (
      <span title={identity} className="selectable font-mono text-xs text-muted-foreground">
        {identity}
      </span>
    );
  }
  return (
    <span title={e.summary ?? undefined} className="text-muted-foreground">
      {e.summary}
    </span>
  );
}

function TagsCell({ tags }: { tags?: Tag[] }) {
  if (!tags?.length) return null;
  return (
    <span title={tags.map((t) => t.name).join(", ")} className="flex min-w-0 items-center gap-1">
      {tags.slice(0, 2).map((t) => (
        <Badge key={t.id} className="min-w-0 shrink">
          <span className="truncate">{t.name}</span>
        </Badge>
      ))}
      {tags.length > 2 && <span className="tabular shrink-0 text-2xs text-faint-foreground">+{tags.length - 2}</span>}
    </span>
  );
}
