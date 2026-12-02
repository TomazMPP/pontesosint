import { Field, Input } from "@/components/ui/input";
import type { BudgetDraft, BudgetErrors } from "./config";

const FIELDS: { name: keyof BudgetDraft; label: string; hint?: string }[] = [
  { name: "steps", label: "Passos" },
  { name: "networkCalls", label: "Chamadas de rede", hint: "Cada redirecionamento conta." },
  { name: "minutes", label: "Minutos", hint: "Sem contar a espera por você." },
  { name: "tokens", label: "Tokens", hint: "Vazio: sem teto." },
  { name: "cost", label: "Custo em US$", hint: "Vazio: sem teto. Só conta em modelo com preço conhecido." },
];

export function BudgetFields({
  draft,
  errors,
  onChange,
}: {
  draft: BudgetDraft;
  errors: BudgetErrors;
  onChange: (draft: BudgetDraft) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {FIELDS.map(({ name, label, hint }) => (
        <Field key={name} label={label} hint={hint} error={errors[name]}>
          <Input
            inputMode="decimal"
            value={draft[name]}
            onChange={(e) => onChange({ ...draft, [name]: e.target.value })}
            className="tabular"
          />
        </Field>
      ))}
    </div>
  );
}
