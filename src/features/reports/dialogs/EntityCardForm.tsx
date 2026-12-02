import { useState } from "react";
import { useDb } from "@/app/query";
import { EntityPicker, type PickedEntity } from "@/components/domain/entity-picker";
import { Field } from "@/components/ui/input";
import { propLabel } from "@/domain/model";
import type { EntityCardNode } from "@/domain/report/doc";
import { ATTRIBUTE_TABLES, listAttributes } from "@/repo/statements";
import { useReportView } from "../editor/context";
import { CheckRow, NodeForm, type NodeFormProps } from "./NodeForm";

type Attrs = EntityCardNode["attrs"];

/** Properties with an accepted value, which are the ones a card shows. */
function useAcceptedProps(investigationId: string, entityId: string | undefined): string[] {
  const { data = [] } = useDb(
    ["report-card-props", investigationId, entityId ?? ""],
    (db) => listAttributes(db, entityId ?? "", { investigationId }),
    ATTRIBUTE_TABLES,
    { enabled: entityId !== undefined },
  );
  return [...new Set(data.filter((a) => a.review_state === "accepted").map((a) => a.prop))];
}

export function EntityCardForm({ attrs, investigationId, onSubmit }: NodeFormProps<Attrs>) {
  const { preview } = useReportView();
  const [entity, setEntity] = useState<PickedEntity | null>(() => {
    const known = attrs && preview?.data.entity.get(attrs.entityId);
    return known ? { id: known.id, label: known.label, type: known.type } : null;
  });
  const [chosen, setChosen] = useState<string[] | null>(attrs?.fields ?? null);
  const props = useAcceptedProps(investigationId, entity?.id);
  const all = [...new Set([...(chosen ?? []), ...props])];
  // A new card starts with everything it can show.
  const fields = chosen ?? props;

  return (
    <NodeForm
      title="Cartão de entidade"
      description="Mostra os atributos aceitos de uma entidade, com status e fontes."
      editing={attrs !== null}
      valid={entity !== null}
      onSubmit={() => entity && onSubmit({ entityId: entity.id, fields })}
    >
      <Field label="Entidade">
        <EntityPicker
          value={entity}
          onChange={(next) => {
            setEntity(next);
            setChosen(null);
          }}
          investigationId={investigationId}
        />
      </Field>
      {entity && (
        <fieldset className="flex flex-col">
          <legend className="pb-1 text-xs font-medium text-muted-foreground">Atributos</legend>
          {all.length === 0 && (
            <p className="text-xs text-faint-foreground">Esta entidade ainda não tem atributo aceito.</p>
          )}
          {all.map((prop) => (
            <CheckRow
              key={prop}
              checked={fields.includes(prop)}
              onChange={(on) => setChosen(on ? [...fields, prop] : fields.filter((p) => p !== prop))}
            >
              {propLabel(prop)}
            </CheckRow>
          ))}
        </fieldset>
      )}
    </NodeForm>
  );
}
