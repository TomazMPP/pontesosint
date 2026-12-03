import { useDb } from "@/app/query";
import { entityName, relationLabel } from "@/domain/model";
import { RELATION_TABLES } from "@/repo/statements";
import { EntityEndChip } from "./EntityEndChip";
import { PanelBody, PanelMissing, PanelPending } from "./parts";
import { getRelation } from "./queries";
import { StatementSection } from "./Statement";

export function RelationDetails({ id }: { id: string }) {
  const { data: rel, error } = useDb(["inspector", "relation", id], (db) => getRelation(db, id), [
    ...RELATION_TABLES,
    "entity",
    "investigation",
  ]);
  if (rel === undefined) return <PanelPending error={error} />;
  if (!rel) return <PanelMissing title="Relação não encontrada" />;
  return (
    <PanelBody>
      <div className="flex flex-col gap-1">
        <EntityEndChip end={rel.source} />
        <p className="text-base font-semibold">{relationLabel(rel.type)}</p>
        <EntityEndChip end={rel.target} />
        {rel.label && <p className="selectable text-sm break-words text-muted-foreground">{rel.label}</p>}
      </div>
      <StatementSection
        type="relation"
        statement={rel}
        text={`${entityName(rel.source)} ${relationLabel(rel.type)} ${entityName(rel.target)}`}
      />
    </PanelBody>
  );
}
