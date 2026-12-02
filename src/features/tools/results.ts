/** What the answers of a run mean on screen: names, filters, counts and what can be triaged. */
import type { Outcome, WmnObservation, WmnSummary } from "@/lib/ipc";
import { KEPT_OUTCOMES, type RunStatus, type ToolResultView, type ToolRun, type Triage } from "@/repo/tools";

export const OUTCOME_LABEL: Record<Outcome, string> = {
  found: "Encontrado",
  conflicting: "Contraditório",
  partial: "Parcial",
  not_found: "Não encontrado",
  blocked: "Bloqueado",
  rate_limited: "Limitado",
  error: "Erro",
  skipped: "Não consultado",
};

const DETAIL_LABEL: Record<string, string> = {
  account_flow: "Usaria cadastro ou login",
  third_party_key: "Usaria a chave de outra pessoa",
  breach_lookup: "Consulta dados vazados",
  no_tls: "Sem conexão segura",
  header_not_reviewed: "Cabeçalho não revisado",
  captcha: "Exige captcha",
  invalid_entry: "Entrada desativada no dataset",
  invalid_for_site: "O nome não serve para este site",
  cancelled: "Busca cancelada antes",
  run_timeout: "Tempo máximo da busca",
  timeout: "Tempo esgotado",
  connect: "Falha de conexão",
  request: "Falha no pedido",
  body: "Resposta interrompida",
  body_too_large: "Resposta grande demais",
  unexpected_response: "Resposta inesperada",
  partial_found: "Parte dos sinais de que existe",
  partial_missing: "Parte dos sinais de que não existe",
  partial_both: "Parte dos sinais dos dois lados",
};

/** `detail` in words. Block markers are text of the site and stay as they came. */
export function detailText(detail: string | null): string | null {
  return detail && (DETAIL_LABEL[detail] ?? detail);
}

/** What the site answered, besides the outcome. */
export function answerText({ http_status, detail }: { http_status: number | null; detail: string | null }): string {
  return [http_status && `HTTP ${http_status}`, detailText(detail)].filter(Boolean).join(" · ");
}

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  queued: "Na fila",
  running: "Em andamento",
  completed: "Concluída",
  failed: "Falhou",
  cancelled: "Interrompida",
};

export const TRIAGE_LABEL: Record<Triage, string> = {
  new: "Por triar",
  accepted: "Aceito",
  dismissed: "Descartado",
};

// ------------------------------------------------------------------ counts and filters

export type Stats = ToolRun["stats"];

export function tally(rows: readonly { outcome: Outcome }[]): Stats {
  const stats: Stats = {};
  for (const { outcome } of rows) stats[outcome] = (stats[outcome] ?? 0) + 1;
  return stats;
}

const sum = (stats: Stats, outcomes: readonly Outcome[]) => outcomes.reduce((n, o) => n + (stats[o] ?? 0), 0);

export const everySite = (stats: Stats) => sum(stats, Object.keys(stats) as Outcome[]);

/** Sites that were asked about the name. */
export const askedSites = (stats: Stats) => everySite(stats) - (stats.skipped ?? 0);

const UNCERTAIN: readonly Outcome[] = ["conflicting", "partial"];

export const uncertainSites = (stats: Stats) => sum(stats, UNCERTAIN);

interface FilterDef {
  id: "found" | "uncertain" | "not_found" | "closed" | "error" | "skipped" | "all";
  label: string;
  /** `null` is every outcome. */
  outcomes: readonly Outcome[] | null;
  /** What these answers do and do not say. */
  hint: string;
}
export type ResultFilter = FilterDef["id"];

export const RESULT_FILTERS: readonly FilterDef[] = [
  {
    id: "found",
    label: "Encontrados",
    outcomes: ["found"],
    hint: "A resposta é a de um perfil que existe. É uma pista a conferir.",
  },
  {
    id: "uncertain",
    label: "Incertos",
    outcomes: UNCERTAIN,
    hint: "Só parte dos sinais bate, ou eles se contradizem. Não contam como encontrados: confira antes de decidir.",
  },
  {
    id: "not_found",
    label: "Não encontrados",
    outcomes: ["not_found"],
    hint: "A resposta é a de um perfil que não existe.",
  },
  {
    id: "closed",
    label: "Bloqueados ou limitados",
    outcomes: ["blocked", "rate_limited"],
    hint: "O site não deixou ver ou pediu para esperar. Não diz se o perfil existe.",
  },
  {
    id: "error",
    label: "Erros",
    outcomes: ["error"],
    hint: "Nenhuma resposta que desse para ler. Não diz se o perfil existe.",
  },
  {
    id: "skipped",
    label: "Não consultados",
    outcomes: ["skipped"],
    hint: "Ficaram de fora, ou a busca parou antes. Não diz se o perfil existe.",
  },
  {
    id: "all",
    label: "Todos",
    outcomes: null,
    hint: "Um site por linha, qualquer que tenha sido a resposta.",
  },
];

const filterDef = (id: ResultFilter) => RESULT_FILTERS.find((f) => f.id === id);

const outcomesOf = (id: ResultFilter) => filterDef(id)?.outcomes ?? null;

export const filterHint = (id: ResultFilter) => filterDef(id)?.hint ?? "";

export function filterCount(stats: Stats, id: ResultFilter): number {
  const outcomes = outcomesOf(id);
  return outcomes ? sum(stats, outcomes) : everySite(stats);
}

export function applyFilter<T extends { outcome: Outcome }>(rows: T[], id: ResultFilter): T[] {
  const outcomes = outcomesOf(id);
  return outcomes ? rows.filter((r) => outcomes.includes(r.outcome)) : rows;
}

/** The filter asked for or, without one, the first with something to look at. */
export function pickFilter(asked: string | null, stats: Stats): ResultFilter {
  const known = RESULT_FILTERS.find((f) => f.id === asked);
  if (known) return known.id;
  if (filterCount(stats, "found") > 0) return "found";
  return filterCount(stats, "uncertain") > 0 ? "uncertain" : "all";
}

// ------------------------------------------------------------------ rows and triage

export type ResultRow = Omit<ToolResultView, "run_id" | "body_sha256" | "created_at">;

/** A site that answered in a scan still running: nothing recorded, nothing to triage. */
export function liveRow(o: WmnObservation): ResultRow {
  return {
    id: `${o.site} ${o.url}`,
    site: o.site,
    category: o.category,
    url: o.url,
    outcome: o.outcome,
    http_status: o.httpStatus,
    detail: o.detail,
    evidence_id: null,
    triage: "new",
    entity_id: null,
    entity_label: null,
    entity_review_state: null,
    entity_deleted_at: null,
  };
}

/** Only what was kept as evidence goes through triage. */
export const needsTriage = (r: ResultRow) => r.evidence_id != null && KEPT_OUTCOMES.includes(r.outcome);

export const canAccept = (r: ResultRow) => needsTriage(r) && r.triage !== "accepted";

/** An accepted result is changed on the account, not here. */
export const canDismiss = (r: ResultRow) => needsTriage(r) && r.triage === "new";

// ------------------------------------------------------------------ sentences

export const quantity = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const foundText = (stats: Stats) =>
  `${quantity(stats.found ?? 0, "encontrado", "encontrados")}, ${quantity(uncertainSites(stats), "incerto", "incertos")}`;

export function endText(username: string, stats: Stats, stopped: WmnSummary["stopped"]): string {
  const how =
    stopped === "cancelled" ? "cancelada" : stopped === "run_timeout" ? "interrompida no tempo máximo" : "concluída";
  return `Busca por "${username}" ${how}: ${foundText(stats)}.`;
}
