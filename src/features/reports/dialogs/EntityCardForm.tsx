import { useState } from "react";
import { useDb } from "@/app/query";
import { EntityPicker, pickedEntity, type PickedEntity } from "@/components/domain/entity-picker";
import { Field } from "@/components/ui/input";
import { ReadError } from "@/components/ui/misc";
import { propLabel, type Entity } from "@/domain/model";
import type { EntityCardNode } from "@/domain/report/doc";
import { ATTRIBUTE_TABLES, listAttributes } from "@/repo/statements";
import { useReportView } from "../editor/context";
import { CheckRow, NodeForm, type NodeFormProps } from "./NodeForm";

type Attrs = EntityCardNode["attrs"];

/** Properties with an accepted value, which are the ones a card shows. */
function useAcceptedProps(investigationId: string, entityId: string | undefined) {
  const { data = [], error } = useDb(
    ["report-card-props", investigationId, entityId ?? ""],
    (db) => listAttributes(db, entityId ?? "", { investigationId }),
    ATTRIBUTE_TABLES,
    { enabled: entityId !== undefined },
  );
  return { props: [...new Set(data.filter((a) => a.review_state === "accepted").map((a) => a.prop))], error };
}

/**
 * The entity of the card being edited, told apart as a fresh pick is: an
 * account with its platform beside the handle. Null for a new card.
 */
export function cardEntity(attrs: Attrs | null, entities: Map<string, Entity> | undefined): PickedEntity | null {
  const known = attrs && entities?.get(attrs.entityId);
  return known ? pickedEntity(known) : null;
}

export function EntityCardForm({ attrs, investigationId, onSubmit }: NodeFormProps<Attrs>) {
  const { preview } = useReportView();
  const [entity, setEntity] = useState(() => cardEntity(attrs, preview?.data.entity));
  const [chosen, setChosen] = useState<string[] | null>(attrs?.fields ?? null);
  const { props, error } = useAcceptedProps(investigationId, entity?.id);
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
      {entity && error && <ReadError title="Não foi possível ler os atributos" error={error} className="py-4" />}
      {entity && !error && (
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
