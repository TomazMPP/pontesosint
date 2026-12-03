/** Creates an attribute, or edits one. The property of an existing attribute does not change. */
import { useState } from "react";
import { useUi } from "@/app/store";
import {
  ACCOUNT_STATUS_LABEL,
  ACCOUNT_STATUSES,
  ATTRIBUTE_PROP_MAP,
  entityName,
  propLabel,
  type Attribute,
  type Entity,
} from "@/domain/model";
import { addAttribute, updateAttribute } from "@/repo/statements";
import { userCtx } from "@/lib/db";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { parseDateInput } from "./dates";
import { confirmNewFact, confirmPromotion } from "./fact";
import { FormBody } from "./FormBody";
import { StatementFields } from "./StatementFields";
import {
  attributeText,
  DATE_HINT,
  draftErrors,
  draftInput,
  draftOf,
  draftPatch,
  newDraft,
  ofAttribute,
  propsFor,
  typedDate,
  type DraftErrors,
} from "./statement";

const LONG_TEXT = new Set(["bio", "description"]);
const accountStatusOptions = ACCOUNT_STATUSES.map((value) => ({ value, label: ACCOUNT_STATUS_LABEL[value] }));

function ValueField({
  prop,
  value,
  onChange,
  error,
}: {
  prop: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  if (prop === "account_status") {
    const known = accountStatusOptions.find((o) => o.value === value);
    return (
      <Field label="Valor" error={error}>
        <Select value={known?.value ?? null} onValueChange={onChange} options={accountStatusOptions} />
      </Field>
    );
  }
  const input = { value, onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  return (
    <Field label="Valor" error={error} hint={ATTRIBUTE_PROP_MAP.get(prop)?.temporal ? DATE_HINT : undefined}>
      {LONG_TEXT.has(prop) ? <Textarea {...input} /> : <Input {...input} />}
    </Field>
  );
}

export function AttributeForm({
  entity,
  attribute,
  initialProp,
  submitLabel,
  onDone,
}: {
  /** Whose attribute it is. */
  /** `data` names an account with its platform. */
  entity: Pick<Entity, "id" | "type" | "label"> & { data?: { platform?: unknown } | null };
  attribute?: Attribute;
  initialProp?: string;
  submitLabel?: string;
  onDone: () => void;
}) {
  const investigationId = useUi((s) => s.investigationId);
  const props = propsFor(entity.type);
  const [prop, setProp] = useState(attribute?.prop ?? initialProp ?? props[0].prop);
  const temporal = ATTRIBUTE_PROP_MAP.get(prop)?.temporal ?? false;
  const initialValue = attribute ? (temporal ? typedDate(attribute.value) : attribute.value) : "";
  const [value, setValue] = useState(initialValue);
  const [initial] = useState(() => (attribute ? draftOf(ofAttribute(attribute)) : newDraft(investigationId)));
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<DraftErrors & { value?: string }>({});

  const changeProp = (next: string) => {
    // A choice of the account status makes no sense as text, and the other way round.
    if (next === "account_status" || prop === "account_status") setValue("");
    setProp(next);
    setErrors({});
  };

  const submit = async () => {
    const found: typeof errors = draftErrors(draft);
    const stored = temporal ? parseDateInput(value) : value.trim();
    const untouched = attribute != null && value === initialValue;
    if (!value.trim()) found.value = "Informe o valor.";
    else if (!stored && !untouched) found.value = DATE_HINT;
    setErrors(found);
    if (Object.keys(found).length > 0) return false;

    if (attribute) {
      const becomesFact = draft.status === "fact" && attribute.status !== "fact";
      if (becomesFact && !(await confirmPromotion(ofAttribute(attribute)))) return false;
      await updateAttribute(userCtx(), attribute.id, {
        ...draftPatch(draft, initial, attribute.qualifiers),
        value: untouched ? undefined : (stored ?? undefined),
      });
      return;
    }
    const row = { prop, value: stored ?? "" };
    if (draft.status === "fact" && !(await confirmNewFact(`${propLabel(prop)}: ${attributeText(row)}`, draft))) return false;
    await addAttribute(userCtx(), { entityId: entity.id, ...row, ...draftInput(draft) });
  };

  return (
    <FormBody
      title={attribute ? `Editar ${propLabel(attribute.prop).toLowerCase()}` : "Novo atributo"}
      description={attribute ? undefined : `O que se afirma sobre ${entityName(entity)}.`}
      submitLabel={submitLabel ?? (attribute ? "Salvar" : "Adicionar")}
      onSubmit={submit}
      onDone={onDone}
    >
      {!attribute && (
        <Field label="Propriedade">
          <Select value={prop} onValueChange={changeProp} options={props.map((p) => ({ value: p.prop, label: p.label }))} />
        </Field>
      )}
      <ValueField
        prop={prop}
        value={value}
        onChange={(v) => {
          setValue(v);
          setErrors((e) => ({ ...e, value: undefined }));
        }}
        error={errors.value}
      />
      <StatementFields
        draft={draft}
        onChange={(patch) => {
          setDraft((d) => ({ ...d, ...patch }));
          setErrors((e) => ({ value: e.value }));
        }}
        errors={errors}
        withEvidence={!attribute}
        pending={attribute != null && attribute.review_state !== "accepted"}
      />
    </FormBody>
  );
}
