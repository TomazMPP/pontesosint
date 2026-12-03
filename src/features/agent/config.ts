/** Defaults of the agent, kept in the `setting` table, and where each provider is. */
import { DEFAULT_MODEL, DEFAULT_SEARCH_PROVIDER, SEARCH_PROVIDER_KEY } from "@/agent/run-state";
import type { Budget, ProviderId } from "@/agent/types";
import type { SqlDriver } from "@/lib/db/driver";
import { localOnlyKey, type SearchProvider, type SecretStatus } from "@/lib/ipc";
import { DEFAULT_BUDGET } from "@/repo/agent";
import { getSetting } from "@/repo/audit";

export const MODEL_KEY = "agent.model";
export const BUDGET_KEY = "agent.budget";

export interface ModelChoice {
  provider: ProviderId;
  model: string;
}

export interface AgentDefaults {
  model: ModelChoice;
  budget: Budget;
  searchProvider: SearchProvider;
}

/** The hosts are fixed in the Rust side; here they only tell the person where the data goes. */
export const PROVIDERS: Record<ProviderId, { label: string; host: string; recipient: string }> = {
  anthropic: { label: "Anthropic", host: "api.anthropic.com", recipient: "Anthropic" },
  openai: { label: "OpenAI", host: "api.openai.com", recipient: "OpenAI" },
  openrouter: { label: "OpenRouter", host: "openrouter.ai", recipient: "OpenRouter e o provedor do modelo que ele escolher" },
  abliteration: { label: "abliteration.ai", host: "api.abliteration.ai", recipient: "abliteration.ai" },
  ollama: { label: "Ollama (local)", host: "localhost:11434", recipient: "Ollama, nesta máquina" },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

export const SEARCH_LABEL: Record<SearchProvider, string> = { brave: "Brave", tavily: "Tavily", exa: "Exa" };
export const SEARCH_IDS = Object.keys(SEARCH_LABEL) as SearchProvider[];

/** Providers with a key, plus the local one, which has none. */
export function usableProviders(secrets: SecretStatus[], localOnly: boolean): ProviderId[] {
  const configured = new Set<string>(secrets.filter((s) => s.configured).map((s) => s.name));
  return PROVIDER_IDS.filter((id) => id === "ollama" || (!localOnly && configured.has(id)));
}

/** The model to start with: the default one when its provider can be used. */
export function firstModel(usable: ProviderId[], preferred: ModelChoice): ModelChoice {
  if (usable.includes(preferred.provider)) return preferred;
  const provider = usable[0];
  return { provider, model: suggestedModel(provider) };
}

/** Models to start from, where the provider's names are not well known. The person may type another. */
const SUGGESTED: Partial<Record<ProviderId, string>> = {
  [DEFAULT_MODEL.provider]: DEFAULT_MODEL.model,
  abliteration: "abliterated-model",
};

export function suggestedModel(provider: ProviderId): string {
  return SUGGESTED[provider] ?? "";
}

export async function loadDefaults(db: SqlDriver): Promise<AgentDefaults> {
  const [model, budget, search] = await Promise.all([
    getSetting<unknown>(db, MODEL_KEY, null),
    getSetting<unknown>(db, BUDGET_KEY, null),
    getSetting<unknown>(db, SEARCH_PROVIDER_KEY, null),
  ]);
  return {
    model: readModel(model),
    budget: readBudget(budget),
    searchProvider: SEARCH_IDS.find((id) => id === search) ?? DEFAULT_SEARCH_PROVIDER,
  };
}

/** Any value but `false` counts: so it does in the Rust side, which is what enforces it. */
export async function isLocalOnly(db: SqlDriver, investigationId: string | null): Promise<boolean> {
  if (investigationId === null) return false;
  return (await getSetting<unknown>(db, localOnlyKey(investigationId), false)) !== false;
}

function readModel(value: unknown): ModelChoice {
  const stored = value as Partial<ModelChoice> | null;
  const provider = PROVIDER_IDS.find((id) => id === stored?.provider);
  return provider && typeof stored?.model === "string" ? { provider, model: stored.model } : { ...DEFAULT_MODEL };
}

function readBudget(value: unknown): Budget {
  const stored = (value ?? {}) as Record<string, unknown>;
  const positive = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined);
  const budget: Budget = {
    steps: positive(stored.steps) ?? DEFAULT_BUDGET.steps,
    networkCalls: positive(stored.networkCalls) ?? (stored.networkCalls === 0 ? 0 : DEFAULT_BUDGET.networkCalls),
    minutes: positive(stored.minutes) ?? DEFAULT_BUDGET.minutes,
  };
  const [tokens, costMicroUsd] = [positive(stored.tokens), positive(stored.costMicroUsd)];
  if (tokens) budget.tokens = tokens;
  if (costMicroUsd) budget.costMicroUsd = costMicroUsd;
  return budget;
}

/** More room for a run that ended: each limit grows by the default one. */
export function extendBudget(budget: Budget, more: Budget): Budget {
  return {
    ...budget,
    steps: budget.steps + more.steps,
    networkCalls: budget.networkCalls + more.networkCalls,
    minutes: budget.minutes + more.minutes,
    tokens: budget.tokens && budget.tokens + (more.tokens ?? budget.tokens),
    costMicroUsd: budget.costMicroUsd && budget.costMicroUsd + (more.costMicroUsd ?? budget.costMicroUsd),
  };
}

// ------------------------------------------------------------------ the form

/** What the person types, field by field. Cost in dollars. */
export interface BudgetDraft {
  steps: string;
  networkCalls: string;
  minutes: string;
  tokens: string;
  cost: string;
}

export function draftOf(budget: Budget): BudgetDraft {
  return {
    steps: String(budget.steps),
    networkCalls: String(budget.networkCalls),
    minutes: String(budget.minutes),
    tokens: budget.tokens === undefined ? "" : String(budget.tokens),
    cost: budget.costMicroUsd === undefined ? "" : String(budget.costMicroUsd / 1_000_000).replace(".", ","),
  };
}

export type BudgetErrors = Partial<Record<keyof BudgetDraft, string>>;

/** The budget of the form, or what is wrong with each field. */
export function readDraft(draft: BudgetDraft): { budget: Budget; errors: null } | { budget: null; errors: BudgetErrors } {
  const errors: BudgetErrors = {};
  const whole = (field: keyof BudgetDraft, min: number): number => {
    const text = draft[field].trim();
    const n = /^\d{1,9}$/.test(text) ? Number(text) : Number.NaN;
    if (!(n >= min)) errors[field] = `Use um número inteiro a partir de ${min}.`;
    return n;
  };
  const budget: Budget = {
    steps: whole("steps", 1),
    networkCalls: whole("networkCalls", 0),
    minutes: whole("minutes", 1),
  };
  if (draft.tokens.trim()) budget.tokens = whole("tokens", 1);
  if (draft.cost.trim()) {
    const usd = Number(draft.cost.trim().replace(",", "."));
    if (!(usd > 0 && usd < 10_000)) errors.cost = "Use um valor em dólares, como 1,50.";
    budget.costMicroUsd = Math.round(usd * 1_000_000);
  }
  return Object.keys(errors).length > 0 ? { budget: null, errors } : { budget, errors: null };
}
