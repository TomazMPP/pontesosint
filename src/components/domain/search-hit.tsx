import { Search } from "lucide-react";
import { ENTITY_TYPE_LABEL, entityName, platformLabel, propLabel, relationLabel } from "@/domain/model";
import type { SearchHit } from "@/repo/search";
import { EntityIcon } from "./entity-icon";
import { Snippet } from "./snippet";
import { cn } from "@/lib/utils";

export const SEARCH_KIND_LABEL: Record<SearchHit["kind"], string> = {
  entity: "Entidade",
  attribute: "Atributo",
  relation: "Relação",
  evidence: "Evidência",
  note: "Nota",
  investigation: "Investigação",
};

export function hitKindLabel(h: SearchHit): string {
  return h.entityType ? ENTITY_TYPE_LABEL[h.entityType] : SEARCH_KIND_LABEL[h.kind];
}

/** What the hit is about, in words: the field or relation name for statements. */
function fieldLabel(h: SearchHit): string | null {
  if (h.kind === "attribute") return propLabel(h.title);
  if (h.kind === "relation") return relationLabel(h.title);
  return null;
}

/**
 * The name of the record a statement belongs to, the same as everywhere
 * else (`entityName`): "@ana (GitHub)". In two parts, so the line can show
 * an account's platform muted after the label.
 */
export function ownerNameParts(h: SearchHit): [name: string, platform: string | null] {
  if (h.parentLabel === null || h.parentType === null) return [h.parentLabel ?? "Sem dono", null];
  const label = h.parentLabel;
  const name = entityName({ type: h.parentType, label, data: { platform: h.parentPlatform } });
  if (name === label || !name.startsWith(label)) return [name, null];
  return [label, name.slice(label.length).trim()];
}

export function HitIcon({ hit }: { hit: SearchHit }) {
  const type = hit.entityType ?? hit.parentType;
  return type ? <EntityIcon type={type} /> : <Search className="text-faint-foreground" />;
}

/**
 * Title line plus snippet. Statements read as "Owner · Field"; everything
 * else shows its own title with the matched terms highlighted. The line
 * cuts from the end, so a platform or field never takes room from the name.
 */
export function HitText({ hit, className }: { hit: SearchHit; className?: string }) {
  const field = fieldLabel(hit);
  const [owner, ownerPlatform] = ownerNameParts(hit);
  return (
    <span className={cn("flex min-w-0 flex-1 flex-col py-0.5", className)}>
      <span className="truncate">
        {field ? (
          <>
            {owner}
            {ownerPlatform && <span className="text-muted-foreground"> {ownerPlatform}</span>}
            <span className="text-faint-foreground"> · {field}</span>
          </>
        ) : (
          <>
            <Snippet text={hit.titleHl || hit.title || "Sem título"} className="text-foreground" />
            {hit.platform && <span className="text-faint-foreground"> · {platformLabel(hit.platform)}</span>}
          </>
        )}
      </span>
      {hit.snippet.trim() && <Snippet text={hit.snippet} className="truncate text-xs" />}
    </span>
  );
}
