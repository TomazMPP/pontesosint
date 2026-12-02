/** Defaults of new agent sessions, in the settings screen. */
import { useState } from "react";
import { useAction, useDb } from "@/app/query";
import { SEARCH_PROVIDER_KEY } from "@/agent/run-state";
import type { Budget } from "@/agent/types";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { SectionHeader, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { userCtx } from "@/lib/db";
import type { SearchProvider } from "@/lib/ipc";
import { setSetting } from "@/repo/audit";
import { Caption, ErrorLine } from "./bits";
import { BudgetFields } from "./BudgetFields";
import {
  BUDGET_KEY,
  draftOf,
  loadDefaults,
  MODEL_KEY,
  PROVIDER_IDS,
  PROVIDERS,
  readDraft,
  SEARCH_IDS,
  SEARCH_LABEL,
  suggestedModel,
  type AgentDefaults,
  type BudgetErrors,
  type ModelChoice,
} from "./config";

const PROVIDER_OPTIONS = PROVIDER_IDS.map((id) => ({ value: id, label: PROVIDERS[id].label }));
const SEARCH_OPTIONS = SEARCH_IDS.map((id) => ({ value: id, label: SEARCH_LABEL[id] }));

export function AgentSettings() {
  const defaults = useDb(["agent-defaults"], loadDefaults, ["setting"]);
  return (
    <section>
      <SectionHeader title="Agente" />
      <p className="mt-2 mb-3 text-sm text-muted-foreground">
        Valem para as próximas sessões. O provedor, o modelo e a tarefa se escolhem de novo em cada uma.
      </p>
      {defaults.isPending && <Spinner />}
      {defaults.isError && <ErrorLine error={defaults.error} />}
      {defaults.data && <Form defaults={defaults.data} />}
    </section>
  );
}

function Form({ defaults }: { defaults: AgentDefaults }) {
  const [model, setModel] = useState(defaults.model);
  const [search, setSearch] = useState(defaults.searchProvider);
  const [draft, setDraft] = useState(() => draftOf(defaults.budget));
  const [errors, setErrors] = useState<BudgetErrors>({});
  const save = useAction(saveDefaults, {
    success: "Padrões do agente salvos",
    error: "Não foi possível salvar os padrões do agente",
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const read = readDraft(draft);
        setErrors(read.errors ?? {});
        if (read.budget) save.mutate({ model: { ...model, model: model.model.trim() }, search, budget: read.budget });
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Provedor" hint="Sem chave para ele, a sessão começa com outro que tenha.">
          <Select
            value={model.provider}
            onValueChange={(provider) => setModel({ provider, model: suggestedModel(provider) })}
            options={PROVIDER_OPTIONS}
          />
        </Field>
        <Field label="Modelo" hint="O nome que o provedor usa.">
          <Input
            value={model.model}
            maxLength={120}
            onChange={(e) => setModel({ ...model, model: e.target.value })}
            className="font-mono text-xs"
          />
        </Field>
        <Field label="Busca na web" hint="Precisa da chave em Credenciais de API.">
          <Select value={search} onValueChange={setSearch} options={SEARCH_OPTIONS} />
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        <Caption>Limites de cada execução</Caption>
        <BudgetFields draft={draft} errors={errors} onChange={setDraft} />
      </div>
      <Button type="submit" className="self-start" disabled={save.isPending}>
        Salvar
      </Button>
    </form>
  );
}

async function saveDefaults({ model, search, budget }: { model: ModelChoice; search: SearchProvider; budget: Budget }) {
  await setSetting(userCtx(), MODEL_KEY, model);
  await setSetting(userCtx(), SEARCH_PROVIDER_KEY, search);
  await setSetting(userCtx(), BUDGET_KEY, budget);
}
