/** Search over every kind of item, with the query in the URL. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router";
import { Search } from "lucide-react";
import { useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { STATUSES, STATUS_LABEL, type Status } from "@/domain/model";
import { INVESTIGATION_SUMMARY_TABLES, listInvestigations } from "@/repo/investigations";
import { search, type SearchKind } from "@/repo/search";
import { ResultList } from "./ResultList";
import { GLOBAL, KIND_PLURAL, countText, groupHits, hasShortTerm, pickScope } from "./results";

const LIMIT = 300;
const TABLES = [
  "search_doc",
  "entity",
  "attribute",
  "relation",
  "note",
  "evidence",
  "citation",
  "investigation",
  "investigation_entity",
  "investigation_evidence",
];
const STATUS_OPTIONS = [
  { value: "all" as const, label: "Todos os status" },
  ...STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] })),
];

/** Query and scope live in the URL; the field keeps its own copy so typing never waits for navigation. */
function useSearchUrl() {
  const [params, setParams] = useSearchParams();
  const { key } = useLocation();
  const navigationType = useNavigationType();
  const q = params.get("q") ?? "";
  const [text, setText] = useState(q);
  useEffect(() => {
    // Typing replaces the entry; anything else (palette, Back) brings a new query.
    if (navigationType !== "REPLACE") setText(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const put = (name: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value.trim()) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  const type = (next: string) => {
    setText(next);
    put("q", next);
  };
  return { q: q.trim(), text, type, scope: params.get("scope"), setScope: (next: string) => put("scope", next) };
}

export function SearchPage() {
  const { q, text, type, scope, setScope } = useSearchUrl();
  const activeId = useUi((s) => s.investigationId);
  const investigations = useDb(
    ["search-page", "investigations"],
    (db) => listInvestigations(db),
    INVESTIGATION_SUMMARY_TABLES,
  );
  const [kind, setKind] = useState<SearchKind | "all">("all");
  const [status, setStatus] = useState<Status | "all">("all");
  const [inactive, setInactive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const picked = pickScope(scope, activeId, investigations.data ?? []);
  const investigationId = picked === GLOBAL ? undefined : picked;
  const { data, error } = useDb(
    ["search-page", "hits", q, investigationId ?? null, status, inactive],
    (db) =>
      search(db, q, {
        investigationId,
        statuses: status === "all" ? undefined : [status],
        includeInactive: inactive,
        limit: LIMIT,
      }),
    TABLES,
    { enabled: !!q && investigations.data !== undefined, keepPrevious: true },
  );
  const failure = investigations.data ? error : investigations.error;

  const groups = useMemo(() => groupHits(data ?? []), [data]);
  // The chosen kind stays on screen when the next query finds none of it.
  const tabs = kind === "all" || groups.some((g) => g.kind === kind) ? groups : [...groups, { kind, hits: [] }];
  const shown = kind === "all" ? groups : groups.filter((g) => g.kind === kind);
  const total = data?.length ?? 0;
  const count = shown.reduce((sum, g) => sum + g.hits.length, 0);

  const focusField = () => inputRef.current?.focus();
  const clearFilters = () => {
    setScope(GLOBAL);
    setKind("all");
    setStatus("all");
  };
  const filtered = !!investigationId || kind !== "all" || status !== "all";

  return (
    <Page>
      <PageHeader title="Busca">
        <div className="flex flex-col gap-2 pb-3">
          <Input
            ref={inputRef}
            autoFocus
            type="search"
            value={text}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "Enter") return;
              e.preventDefault();
              listRef.current?.querySelector<HTMLElement>('[role="option"]')?.focus();
            }}
            placeholder="Nome, handle, URL, hash ou trecho"
            aria-label="Buscar"
            aria-describedby="search-notes"
            className="max-w-2xl"
          />
          <div className="flex flex-wrap items-center gap-2">
            {!!investigations.data?.length && (
              <Select
                value={picked}
                // Back to the active investigation, the search follows it again.
                onValueChange={(v) => setScope(v === activeId ? "" : v)}
                options={[
                  { value: GLOBAL, label: "Base global" },
                  ...investigations.data.map((i) => ({ value: i.id, label: i.title })),
                ]}
                aria-label="Filtrar por investigação"
                className="h-7 w-48"
              />
            )}
            <Select
              value={status}
              onValueChange={setStatus}
              options={STATUS_OPTIONS}
              aria-label="Filtrar por status"
              className="h-7 w-40"
            />
            <Button
              variant={inactive ? "secondary" : "ghost"}
              aria-pressed={inactive}
              onClick={() => setInactive(!inactive)}
            >
              Incluir rejeitados e retratados
            </Button>
          </div>
          {q && total > 0 && (
            <Tabs
              value={kind}
              onValueChange={(v) => setKind(v as SearchKind | "all")}
              className="max-w-full overflow-x-auto [scrollbar-width:none]"
            >
              <SegmentedList aria-label="Tipo de resultado" className="w-max">
                <SegmentedTab value="all">
                  Tudo <span className="tabular text-faint-foreground">{total}</span>
                </SegmentedTab>
                {tabs.map((g) => (
                  <SegmentedTab key={g.kind} value={g.kind}>
                    {KIND_PLURAL[g.kind]} <span className="tabular text-faint-foreground">{g.hits.length}</span>
                  </SegmentedTab>
                ))}
              </SegmentedList>
            </Tabs>
          )}
          <p id="search-notes" className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground empty:hidden">
            {q && data && (
              <span role="status" className="tabular">
                {countText(count)}
              </span>
            )}
            {q && total === LIMIT && <span>A busca para nos {LIMIT} primeiros. Escreva mais para refinar.</span>}
            {q && status !== "all" && <span>Só atributos e relações têm status.</span>}
            {hasShortTerm(q) && <span>Termos com menos de 3 caracteres só encontram o início das palavras.</span>}
          </p>
        </div>
      </PageHeader>
      <PageBody>
        {!q ? (
          <EmptyState
            icon={<Search />}
            title="Busque em tudo o que a base guarda"
            description="Entidades, atributos, relações, evidências, notas e investigações, por palavra ou por parte de um handle, URL ou hash."
            action={<Button onClick={focusField}>Escrever a busca</Button>}
          />
        ) : failure && !data ? (
          <EmptyState
            title="Não foi possível buscar"
            description={`Nada foi alterado na base. Erro: ${failure.message}`}
          />
        ) : !data ? (
          <Spinner className="mx-6 my-4" />
        ) : count > 0 ? (
          <ResultList groups={shown} listRef={listRef} onExit={focusField} />
        ) : (
          <EmptyState
            icon={<Search />}
            title={`Nada encontrado para “${q}”`}
            description={
              filtered
                ? "Os filtros limitam o escopo, o tipo ou o status dos resultados."
                : "Confira a grafia ou busque por uma parte do texto."
            }
            action={
              filtered ? (
                <Button onClick={clearFilters}>Limpar filtros</Button>
              ) : inactive ? (
                <Button onClick={focusField}>Mudar a busca</Button>
              ) : (
                <Button onClick={() => setInactive(true)}>Incluir rejeitados e retratados</Button>
              )
            }
          />
        )}
      </PageBody>
    </Page>
  );
}
