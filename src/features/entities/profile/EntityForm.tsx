/** Edits the name, the summary and the data of an entity. */
import { useState } from "react";
import { ACCOUNT_STATUS_LABEL, ACCOUNT_STATUSES, ENTITY_TYPE_LABEL, PLATFORMS, platformLabel } from "@/domain/model";
import { updateEntity } from "@/repo/entities";
import { userCtx } from "@/lib/db";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useProfile } from "./context";
import { editedEntity, fieldError, fieldsOf, fieldText, type EntityField } from "./entity-fields";
import { FormBody } from "./FormBody";
import { DATE_HINT } from "./statement";

const NONE = "none";

const accountStatuses = ACCOUNT_STATUSES.map((value) => ({ value: value as string, label: ACCOUNT_STATUS_LABEL[value] }));
const platforms = PLATFORMS.map((value) => ({ value: value as string, label: platformLabel(value) }));

function Control({ field, value, onChange }: { field: EntityField; value: string; onChange: (v: string) => void }) {
  if (field.kind === "platform" || field.kind === "account_status") {
    const options = field.kind === "platform" ? platforms : accountStatuses;
    // A platform written by an import may not be in the list.
    const known = !value || options.some((o) => o.value === value);
    return (
      <Select
        value={value || NONE}
        onValueChange={(v) => onChange(v === NONE ? "" : v)}
        options={[
          { value: NONE, label: "Não informada" },
          ...options,
          ...(known ? [] : [{ value, label: platformLabel(value) }]),
        ]}
      />
    );
  }
  return (
    <Input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={field.kind === "code" ? "font-mono" : field.kind === "text" ? undefined : "tabular"}
    />
  );
}

export function EntityForm({ onDone }: { onDone: () => void }) {
  const { entity } = useProfile();
  const fields = fieldsOf(entity.type);
  const [label, setLabel] = useState(entity.label);
  const [summary, setSummary] = useState(entity.summary ?? "");
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, fieldText(f, entity.data)])),
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  const submit = async () => {
    const found = Object.fromEntries(fields.map((f) => [f.key, fieldError(f, texts[f.key])]));
    if (!label.trim()) found.label = "Informe o nome.";
    setErrors(found);
    if (Object.values(found).some(Boolean)) return false;
    await updateEntity(userCtx(), entity.id, { ...editedEntity(entity, label, texts), summary: summary.trim() || null });
  };

  return (
    <FormBody title={`Editar ${ENTITY_TYPE_LABEL[entity.type].toLowerCase()}`} onSubmit={submit} onDone={onDone}>
      <Field label="Nome" error={errors.label}>
        <Input value={label} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field label="Resumo" hint="Uma ou duas linhas que ajudam a distinguir este registro.">
        <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} className="min-h-16" />
      </Field>
      {fields.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {fields.map((f) => (
            <Field
              key={f.key}
              label={f.label}
              error={errors[f.key]}
              hint={f.kind === "date" ? DATE_HINT : f.kind === "coordinate" ? "Em graus decimais." : undefined}
            >
              <Control
                field={f}
                value={texts[f.key]}
                onChange={(v) => {
                  setTexts((t) => ({ ...t, [f.key]: v }));
                  setErrors((e) => ({ ...e, [f.key]: undefined }));
                }}
              />
            </Field>
          ))}
        </div>
      )}
    </FormBody>
  );
}
