import { useDb } from "@/app/query";
import { propLabel } from "@/domain/model";
import { ATTRIBUTE_TABLES } from "@/repo/statements";
import { Badge } from "@/components/ui/misc";
import { attributeText } from "@/features/entities/profile/statement";
import { EntityEndChip } from "./EntityEndChip";
import { AttributeValue, PanelBody, PanelMissing, PanelPending } from "./parts";
import { getAttribute } from "./queries";
import { StatementSection } from "./Statement";

const RANK_LABEL = { preferred: "Valor preferido", deprecated: "Valor contestado" };

export function AttributeDetails({ id }: { id: string }) {
  const { data: attr, error } = useDb(["inspector", "attribute", id], (db) => getAttribute(db, id), [
    ...ATTRIBUTE_TABLES,
    "entity",
    "investigation",
  ]);
  if (attr === undefined) return <PanelPending error={error} />;
  if (!attr) return <PanelMissing title="Atributo não encontrado" />;
  return (
    <PanelBody>
      <div className="flex flex-col gap-1">
        <EntityEndChip end={attr.owner} />
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {propLabel(attr.prop)}
          {attr.rank !== "normal" && <Badge variant="outline">{RANK_LABEL[attr.rank]}</Badge>}
        </div>
        <AttributeValue attr={attr} className="selectable text-base font-semibold" />
      </div>
      <StatementSection
        type="attribute"
        statement={attr}
        text={`${propLabel(attr.prop)}: ${attributeText(attr)}`}
      />
    </PanelBody>
  );
}
