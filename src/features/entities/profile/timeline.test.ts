import { describe, expect, it } from "vitest";
import type { Attribute, StatementBase } from "@/domain/model";
import type { DatedEvidence, RelationView } from "@/repo/statements";
import { buildTimeline, groupByYear } from "./timeline";

const base = (id: string): StatementBase => ({
  id,
  status: "claim",
  confidence: null,
  credibility: null,
  valid_from: null,
  valid_to: null,
  investigation_id: null,
  qualifiers: {},
  origin: "user",
  origin_ref: null,
  review_state: "accepted",
  created_at: "2026-01-01T12:00:00.000Z",
  updated_at: "2026-01-01T12:00:00.000Z",
  updated_by: "user",
  retracted_at: null,
  retraction_reason: null,
});

const attribute = (id: string, patch: Partial<Attribute>): Attribute => ({
  ...base(id),
  entity_id: "e",
  prop: "occupation",
  value: "Jornalista",
  value_norm: null,
  rank: "normal",
  ...patch,
});

const relation = (id: string, patch: Partial<RelationView>): RelationView => ({
  ...base(id),
  source_id: "e",
  target_id: "o",
  type: "works_at",
  label: null,
  direction: "out",
  other_id: "o",
  other_label: "Empresa",
  other_type: "organization",
  other_platform: null,
  ...patch,
});

const evidence = (id: string, published_at: string | null, collected_at: string): DatedEvidence => ({
  id,
  kind: "webpage",
  title: id,
  published_at,
  collected_at,
});

const keys = (t: ReturnType<typeof buildTimeline>) => t.dated.map((e) => e.key);

describe("buildTimeline", () => {
  it("orders statements and evidence by date, oldest first", () => {
    const t = buildTimeline({
      attributes: [
        attribute("job", { valid_from: "2019-03" }),
        attribute("born", { prop: "birth_date", value: "1990-05-02" }),
      ],
      relations: [relation("work", { valid_from: "2019", valid_to: "2021" })],
      evidence: [evidence("page", "2020-06-01", "2026-02-03T15:00:00.000Z")],
    });
    expect(keys(t)).toEqual([
      "attribute:born",
      "relation:work",
      "attribute:job",
      "evidence:page:published",
      "evidence:page:collected",
    ]);
    expect(t.dated.map((e) => e.date)).toEqual(["1990-05-02", "2019", "2019-03", "2020-06-01", "2026-02-03"]);
    expect(t.dated[1].period).toBe("2019 a 2021");
  });

  it("dates by the end when only the end is known", () => {
    const t = buildTimeline({ attributes: [], relations: [relation("r", { valid_to: "2021" })], evidence: [] });
    expect(t.dated[0]).toMatchObject({ date: "2021", period: "até 2021" });
  });

  it("keeps undated statements apart", () => {
    const t = buildTimeline({
      attributes: [attribute("a", {}), attribute("b", { prop: "birth_date", value: "por volta de 1990" })],
      relations: [relation("r", {})],
      evidence: [],
    });
    expect(t.dated).toEqual([]);
    expect(t.undated.map((s) => s.row.id)).toEqual(["a", "b", "r"]);
  });

  it("leaves out what was retracted or rejected", () => {
    const t = buildTimeline({
      attributes: [attribute("a", { valid_from: "2019", retracted_at: "2026-01-02T12:00:00.000Z" })],
      relations: [relation("r", { review_state: "rejected" })],
      evidence: [],
    });
    expect(t).toEqual({ dated: [], undated: [] });
  });

  it("groups by year", () => {
    const t = buildTimeline({
      attributes: [attribute("a", { valid_from: "2019" }), attribute("b", { valid_from: "2019-08" }), attribute("c", { valid_from: "2021" })],
      relations: [],
      evidence: [],
    });
    expect(groupByYear(t.dated).map((g) => [g.year, g.entries.length])).toEqual([["2019", 2], ["2021", 1]]);
  });
});
