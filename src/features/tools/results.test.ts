import { describe, expect, it } from "vitest";
import type { Outcome } from "@/lib/ipc";
import {
  answerText,
  applyFilter,
  askedSites,
  canAccept,
  canDismiss,
  detailText,
  endText,
  everySite,
  filterCount,
  foundText,
  liveRow,
  needsTriage,
  OUTCOME_LABEL,
  pickFilter,
  RESULT_FILTERS,
  tally,
  type ResultRow,
} from "./results";

const row = (outcome: Outcome, over: Partial<ResultRow> = {}): ResultRow => ({
  id: outcome,
  site: "Exemplo",
  category: "social",
  url: "https://example.com/ana",
  outcome,
  http_status: 200,
  detail: null,
  evidence_id: "ev",
  triage: "new",
  entity_id: null,
  entity_label: null,
  entity_review_state: null,
  entity_deleted_at: null,
  ...over,
});

const ALL = Object.keys(OUTCOME_LABEL) as Outcome[];

describe("counts", () => {
  const stats = tally([row("found"), row("partial"), row("conflicting"), row("blocked"), row("skipped"), row("skipped")]);

  it("counts each outcome once", () => {
    expect(stats).toEqual({ found: 1, partial: 1, conflicting: 1, blocked: 1, skipped: 2 });
    expect(everySite(stats)).toBe(6);
  });

  it("does not count a skipped site as asked", () => {
    expect(askedSites(stats)).toBe(4);
    expect(askedSites({})).toBe(0);
  });

  it("says found and uncertain apart", () => {
    expect(foundText(stats)).toBe("1 encontrado, 2 incertos");
    expect(foundText({})).toBe("0 encontrados, 0 incertos");
  });
});

describe("filters", () => {
  const rows = ALL.map((o) => row(o));
  const stats = tally(rows);

  it("puts each outcome under one filter only", () => {
    const ids = RESULT_FILTERS.filter((f) => f.id !== "all").map((f) => f.id);
    for (const o of ALL) expect(ids.filter((id) => filterCount({ [o]: 1 }, id) === 1)).toHaveLength(1);
    expect(filterCount(stats, "all")).toBe(ALL.length);
  });

  it("never shows uncertain answers as found", () => {
    expect(applyFilter(rows, "found").map((r) => r.outcome)).toEqual(["found"]);
    expect(applyFilter(rows, "uncertain").map((r) => r.outcome)).toEqual(["conflicting", "partial"]);
  });

  it("keeps blocked and limited together and away from errors", () => {
    expect(applyFilter(rows, "closed").map((r) => r.outcome)).toEqual(["blocked", "rate_limited"]);
    expect(applyFilter(rows, "error").map((r) => r.outcome)).toEqual(["error"]);
    expect(applyFilter(rows, "all")).toBe(rows);
  });

  it("starts on the first filter with something to look at", () => {
    expect(pickFilter(null, { found: 1, partial: 1 })).toBe("found");
    expect(pickFilter(null, { partial: 1, not_found: 3 })).toBe("uncertain");
    expect(pickFilter(null, { not_found: 3 })).toBe("all");
  });

  it("obeys the address, unless it makes no sense", () => {
    expect(pickFilter("error", { found: 1 })).toBe("error");
    expect(pickFilter("nada", { found: 1 })).toBe("found");
  });
});

describe("triage", () => {
  it("is only for what was kept as evidence", () => {
    expect(ALL.filter((o) => needsTriage(row(o)))).toEqual(["found", "conflicting", "partial"]);
    expect(needsTriage(row("found", { evidence_id: null }))).toBe(false);
  });

  it("lets a dismissed result be accepted, never the reverse", () => {
    expect([canAccept(row("found")), canDismiss(row("found"))]).toEqual([true, true]);
    const dismissed = row("found", { triage: "dismissed" });
    expect([canAccept(dismissed), canDismiss(dismissed)]).toEqual([true, false]);
    const accepted = row("found", { triage: "accepted" });
    expect([canAccept(accepted), canDismiss(accepted)]).toEqual([false, false]);
  });

  it("has nothing to decide while the scan runs", () => {
    const live = liveRow({
      site: "Exemplo",
      category: "social",
      url: "https://example.com/ana",
      requestUrl: "https://example.com/ana",
      method: "GET",
      outcome: "found",
      httpStatus: 200,
      detail: null,
      location: null,
      bodySha256: null,
      bodySize: null,
      bodyMime: null,
      bodyStored: false,
      isApi: false,
      collectedAt: null,
      elapsedMs: null,
      platformId: null,
      idScheme: null,
    });
    expect(live).toMatchObject({ site: "Exemplo", outcome: "found", http_status: 200, triage: "new" });
    expect(needsTriage(live)).toBe(false);
  });
});

describe("words", () => {
  it("translates known details and keeps the rest as text", () => {
    expect(detailText("no_tls")).toBe("Sem conexão segura");
    expect(detailText("Just a moment...")).toBe("Just a moment...");
    expect(detailText(null)).toBeNull();
  });

  it("puts the status and the detail together", () => {
    expect(answerText({ http_status: 403, detail: "captcha" })).toBe("HTTP 403 · Exige captcha");
    expect(answerText({ http_status: 404, detail: null })).toBe("HTTP 404");
    expect(answerText({ http_status: null, detail: null })).toBe("");
  });

  it("tells how the run ended", () => {
    expect(endText("ana", { found: 2 }, null)).toBe('Busca por "ana" concluída: 2 encontrados, 0 incertos.');
    expect(endText("ana", {}, "cancelled")).toContain("cancelada");
    expect(endText("ana", {}, "run_timeout")).toContain("tempo máximo");
  });
});
