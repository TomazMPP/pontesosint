/** Links the entity to another one, or edits a link. The two ends of an existing link do not change. */
import { useState } from "react";
import { Plus } from "lucide-react";
import { useUi } from "@/app/store";
import {
  ENTITY_TYPE_LABEL,
  entityName,
  platformLabel,
  relationLabel,
  RELATION_TYPE_MAP,
  type Entity,
  type EntityType,
} from "@/domain/model";
import { addRelation, updateRelation, type RelationView } from "@/repo/statements";
import { userCtx } from "@/lib/db";
import { nameData } from "@/repo/core";
import { EntityPicker, pickedEntity, type PickedEntity } from "@/components/domain/entity-picker";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { NewEntityDialog } from "@/features/entities/NewEntityDialog";
import { confirmNewFact, confirmPromotion } from "./fact";
import { FormBody } from "./FormBody";
import { StatementFields } from "./StatementFields";
import {
  draftErrors,
  draftInput,
  draftOf,
  draftPatch,
  newDraft,
  ofRelation,
  otherName,
  relationTypesFor,
  type Direction,
  type DraftErrors,
} from "./statement";

/** Types the other end may have; all of them when the relation does not say. */
function otherTypes(type: string, direction: Direction): EntityType[] | undefined {
  const def = RELATION_TYPE_MAP.get(type);
  return direction === "out" ? def?.to : def?.from;
}

export function RelationForm({
  entity,
  relation,
  submitLabel,
  onDone,
}: {
  /** The end the relation is seen from; `data` names an account with its platform. */
  entity: Pick<Entity, "id" | "type" | "label"> & { data?: { platform?: unknown } | null };
  relation?: RelationView;
  submitLabel?: string;
  onDone: () => void;
}) {
  const investigationId = useUi((s) => s.investigationId);
  const [direction, setDirection] = useState<Direction>(relation?.direction ?? "out");
  const [type, setType] = useState(relation?.type ?? relationTypesFor(entity.type, "out")[0].type);
  const [other, setOther] = useState<PickedEntity | null>(() =>
    relation
      ? {
          id: relation.other_id,
          label: relation.other_label,
          type: relation.other_type,
          hint: relation.other_platform ? platformLabel(relation.other_platform) : undefined,
          data: nameData(relation.other_platform),
        }
      : null,
  );
  const name = entityName(entity);
  const [creating, setCreating] = useState(false);
  const [initial] = useState(() => (relation ? draftOf(ofRelation(relation)) : newDraft(investigationId)));
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<DraftErrors & { other?: string }>({});

  const types = relationTypesFor(entity.type, direction, relation?.other_type).map((r) => r.type);
  // A type written by a tool or an import may not be in the list.
  if (relation && !types.includes(relation.type)) types.push(relation.type);
  const allowed = otherTypes(type, direction);

  const change = (nextType: string, nextDirection: Direction) => {
    const fits = otherTypes(nextType, nextDirection);
    if (other && fits && !fits.includes(other.type)) setOther(null);
    setType(nextType);
    setDirection(nextDirection);
    setErrors({});
  };
  const changeDirection = (next: Direction) => {
    const valid = relationTypesFor(entity.type, next).map((r) => r.type);
    change(valid.includes(type) ? type : valid[0], next);
  };

  const submit = async () => {
    const found: typeof errors = draftErrors(draft);
    if (!other) found.other = "Escolha a outra entidade.";
    else if (!relation && allowed && !allowed.includes(other.type)) {
      found.other = `Esta relação não aceita ${ENTITY_TYPE_LABEL[other.type].toLowerCase()}.`;
    }
    setErrors(found);
    if (!other || Object.keys(found).length > 0) return false;

    if (relation) {
      const becomesFact = draft.status === "fact" && relation.status !== "fact";
      if (becomesFact && !(await confirmPromotion(ofRelation({ ...relation, type })))) return false;
      await updateRelation(userCtx(), relation.id, { ...draftPatch(draft, initial, relation.qualifiers), type });
      return;
    }
    const text = `${name} ${relationLabel(type, direction === "in")} ${entityName(other)}`;
    if (draft.status === "fact" && !(await confirmNewFact(text, draft))) return false;
    const ends =
      direction === "out"
        ? { sourceId: entity.id, targetId: other.id }
        : { sourceId: other.id, targetId: entity.id };
    await addRelation(userCtx(), { ...ends, type, ...draftInput(draft) });
  };

  return (
    <>
      <FormBody
        title={relation ? "Editar relação" : "Nova relação"}
        description={relation ? `${name} e ${otherName(relation)}` : undefined}
        submitLabel={submitLabel ?? (relation ? "Salvar" : "Adicionar")}
        onSubmit={submit}
        onDone={onDone}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {!relation && (
            <Field label="Direção">
              <Select<Direction>
                value={direction}
                onValueChange={changeDirection}
                options={[
                  { value: "out", label: `De ${name}` },
                  { value: "in", label: `Para ${name}` },
                ]}
              />
            </Field>
          )}
          <Field label="Tipo">
            <Select
              value={type}
              onValueChange={(t) => change(t, direction)}
              options={types.map((value) => ({ value, label: relationLabel(value, direction === "in") }))}
            />
          </Field>
        </div>
        {!relation && (
          <Field label="Outra entidade" error={errors.other}>
            <div className="flex gap-2">
              <EntityPicker
                value={other}
                onChange={(e) => {
                  setOther(e);
                  setErrors((x) => ({ ...x, other: undefined }));
                }}
                types={allowed}
                excludeIds={[entity.id]}
                className="min-w-0 flex-1"
              />
              <Button size="md" onClick={() => setCreating(true)}>
                <Plus /> Criar
              </Button>
            </div>
          </Field>
        )}
        <StatementFields
          draft={draft}
          onChange={(patch) => {
            setDraft((d) => ({ ...d, ...patch }));
            setErrors((e) => ({ other: e.other }));
          }}
          errors={errors}
          withEvidence={!relation}
          pending={relation != null && relation.review_state !== "accepted"}
        />
      </FormBody>
      {/* Outside of the form: its keys and its submit must not reach this one. */}
      <NewEntityDialog
        open={creating}
        onOpenChange={setCreating}
        initialType={allowed?.[0]}
        investigationId={draft.investigationId}
        onCreated={(e) => {
          setOther(pickedEntity(e));
          setErrors((x) => ({ ...x, other: undefined }));
        }}
      />
    </>
  );
}
