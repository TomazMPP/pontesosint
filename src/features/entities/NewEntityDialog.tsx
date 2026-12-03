/** Creates an entity. Detects selectors and warns instead of duplicating one that exists. */
import { useState } from "react";
import { useNavigate } from "react-router";
import { entityHref } from "@/app/links";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { EvidencePicker, type PickedEvidence } from "@/components/domain/evidence-picker";
import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ENTITY_TYPE_LABEL, ENTITY_TYPES, type Entity, type EntityType, type MemberRole } from "@/domain/model";
import { normalizeText } from "@/domain/normalize";
import { useInvestigations } from "@/features/investigations/scope";
import { db, userCtx } from "@/lib/db";
import {
  createEntity,
  ENTITY_TABLES,
  findExisting,
  mustGetEntity,
  peopleNamed,
  restoreEntities,
} from "@/repo/entities";
import { addToInvestigation } from "@/repo/investigations";
import { isSelector, ROLE_OPTIONS } from "./list-format";
import {
  betterType,
  derivedValues,
  draftData,
  draftErrors,
  draftKeys,
  draftLabel,
  suggestType,
  type Values,
} from "./new-entity-draft";
import { NewEntityField } from "./new-entity-field";
import { ExistingRecord, Namesakes } from "./new-entity-known";
import { fieldsOf, type EntityField } from "./profile/entity-fields";
import { FormBody, FormDialog } from "./profile/FormBody";
import { DATE_HINT } from "./profile/statement";

export interface NewEntityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialType?: EntityType;
  initialLabel?: string;
  /** Adds the entity to this investigation. Default: the active one. Null: none. */
  investigationId?: string | null;
  role?: MemberRole;
  /** `created` is false when the selector already existed and the person chose to use it. */
  onCreated?: (entity: Entity, created: boolean) => void;
}

export function NewEntityDialog({ open, onOpenChange, ...props }: NewEntityDialogProps) {
  return (
    <FormDialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <NewEntityForm {...props} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </FormDialog>
  );
}

const NONE = "none";
const TYPE_OPTIONS = ENTITY_TYPES.map((value) => ({ value, label: ENTITY_TYPE_LABEL[value] }));

const FIELD_HINT: Partial<Record<EntityField["kind"], string>> = {
  date: DATE_HINT,
  coordinate: "Em graus decimais.",
};

function NewEntityForm({
  initialType,
  initialLabel = "",
  investigationId,
  role: initialRole = "related",
  onCreated,
  onClose,
}: Omit<NewEntityDialogProps, "open" | "onOpenChange"> & { onClose: () => void }) {
  const navigate = useNavigate();
  const [text, setText] = useState(initialLabel);
  const [pickedType, setPickedType] = useState<EntityType | null>(null);
  /** Only what the person changed: the other fields follow the text. */
  const [edited, setEdited] = useState<Values>({});
  const [evidence, setEvidence] = useState<PickedEvidence[]>([]);
  const [summary, setSummary] = useState("");
  const [pickedInvestigation, setPickedInvestigation] = useState<string | null>(null);
  const [role, setRole] = useState(initialRole);
  const [attempted, setAttempted] = useState(false);

  const detected = suggestType(text);
  const type = pickedType ?? initialType ?? detected ?? "person";
  const better = initialType && !pickedType ? betterType(type, text) : null;
  const values: Values = { ...derivedValues(type, text), ...edited, evidence_id: evidence[0]?.id ?? "" };
  const draft = { type, text, values };
  const errors = attempted ? draftErrors(draft) : {};

  const active = useUi((s) => s.investigationId);
  const { data: investigations } = useInvestigations();
  const wanted = pickedInvestigation ?? (investigationId === undefined ? active : investigationId);
  // The active investigation may have been deleted.
  const investigation = investigations?.find((i) => i.id === wanted)?.id;

  const keys = draftKeys(draft);
  const { data: existing, refetch } = useDb(
    ["new-entity", "keys", ...keys],
    (db) => findExisting(db, type, draftLabel(draft), draftData(draft)),
    [...ENTITY_TABLES, "entity_key"],
    { enabled: keys.length > 0 },
  );
  const name = type === "person" ? normalizeText(text) : "";
  const { data: namesakes = [] } = useDb(["new-entity", "people", name], (db) => peopleNamed(db, name), ENTITY_TABLES, {
    enabled: name !== "",
  });

  const open = (entity: Entity) => {
    // Closing may change the URL of this screen, so it comes before leaving it.
    onClose();
    navigate(entityHref(entity.id));
  };
  const finish = (entity: Entity, created: boolean) => {
    if (!onCreated) return open(entity);
    onClose();
    onCreated(entity, created);
  };
  const reuse = async (entity: Entity) => {
    if (entity.deleted_at) await restoreEntities(userCtx(), [entity.id]);
    if (investigation) await addToInvestigation(userCtx(), investigation, [entity.id], role);
    finish(await mustGetEntity(db, entity.id), false);
  };
  const reuseNamesake = useAction(reuse, { error: "Não foi possível usar o registro" });

  const submit = async () => {
    if (existing) return reuse(existing);
    setAttempted(true);
    if (Object.keys(draftErrors(draft)).length > 0) return false;
    // Found only now: the panel shows the record and the person decides.
    if (keys.length > 0 && (await refetch({ throwOnError: true })).data) return false;
    const result = await createEntity(userCtx(), {
      type,
      label: draftLabel(draft),
      data: draftData(draft),
      summary,
      investigationId: investigation,
      role,
    });
    finish(result.entity, result.created);
  };

  const edit = (field: string) => (value: string) => setEdited((e) => ({ ...e, [field]: value }));

  return (
    <FormBody
      title={initialType === "person" ? "Nova pessoa" : "Nova entidade"}
      submitLabel={!existing ? "Criar" : existing.deleted_at ? "Restaurar e usar" : "Usar o registro existente"}
      disabled={!investigations}
      onSubmit={submit}
      // `finish` already closed the dialog.
      onDone={() => {}}
    >
      <Field
        label="Nome ou identificador"
        hint="Nome, @handle, e-mail, URL, telefone ou domínio."
        error={errors.text}
      >
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoComplete="off"
          className={isSelector(type) ? "font-mono" : undefined}
        />
      </Field>
      {existing && <ExistingRecord entity={existing} onOpen={onCreated ? undefined : () => open(existing)} />}
      {namesakes.length > 0 && (
        <Namesakes
          people={namesakes}
          disabled={reuseNamesake.isPending || !investigations}
          onUse={(e) => reuseNamesake.mutate(e)}
          onOpen={onCreated ? undefined : open}
        />
      )}
      <Field
        label="Tipo"
        hint={
          better ? (
            <>
              O texto parece ser do tipo {ENTITY_TYPE_LABEL[better]}.{" "}
              <Button variant="link" size="xs" className="h-auto px-0" onClick={() => setPickedType(better)}>
                Mudar o tipo
              </Button>
            </>
          ) : (
            !pickedType && !initialType && detected && "Sugerido pelo texto."
          )
        }
      >
        <Select value={type} onValueChange={setPickedType} options={TYPE_OPTIONS} />
      </Field>
      {fieldsOf(type).length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {fieldsOf(type).map((f) => (
            <Field key={f.key} label={f.label} hint={FIELD_HINT[f.kind]} error={errors[f.key]}>
              <NewEntityField kind={f.kind} value={values[f.key] ?? ""} onChange={edit(f.key)} />
            </Field>
          ))}
          {type === "account" && values.platform === "other" && (
            <Field label="Nome do site" error={errors.site}>
              <NewEntityField kind="text" value={values.site ?? ""} onChange={edit("site")} />
            </Field>
          )}
        </div>
      )}
      {(type === "document" || type === "image") && (
        <Field label="Evidência" hint="O arquivo guardado no cofre, quando houver.">
          <EvidencePicker value={evidence} onChange={setEvidence} max={1} />
        </Field>
      )}
      <Field label="Resumo" hint="Opcional. Uma ou duas linhas que ajudam a distinguir este registro.">
        <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} className="min-h-16" />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Investigação">
          <Select
            value={investigation ?? NONE}
            onValueChange={setPickedInvestigation}
            options={[
              { value: NONE, label: "Nenhuma (base global)" },
              ...(investigations ?? []).map((i) => ({ value: i.id, label: i.title })),
            ]}
          />
        </Field>
        {investigation && (
          <Field label="Papel">
            <Select value={role} onValueChange={setRole} options={ROLE_OPTIONS} />
          </Field>
        )}
      </div>
    </FormBody>
  );
}
