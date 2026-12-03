import { describe, expect, it } from "vitest";
import type { Attribute, EntityType, StatementBase } from "@/domain/model";
import type { RelationView } from "@/repo/statements";
import { groupByRelation, identitySections, interestStatements, networkStatements, tabsFor } from "./sections";
import { ofAttribute, ofRelation, type Statement } from "./statement";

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

const attribute = (id: string, prop: string): Statement => {
  const row: Attribute = { ...base(id), entity_id: "e", prop, value: "x", value_norm: null, rank: "normal" };
  return ofAttribute(row);
};

const relation = (id: string, type: string, direction: "in" | "out", other_type: EntityType): Statement => {
  const row: RelationView = {
    ...base(id),
    source_id: direction === "out" ? "e" : "o",
    target_id: direction === "out" ? "o" : "e",
    type,
    label: null,
    direction,
    other_id: "o",
    other_label: "Outro",
    other_type,
    other_platform: null,
  };
  return ofRelation(row);
};

const ids = (statements: Statement[]) => statements.map((s) => s.row.id);

describe("tabsFor", () => {
  it("shows every tab to a person and hides those that make no sense for a selector", () => {
    expect(tabsFor("person").map((t) => t.id)).toContain("identities");
    const email = tabsFor("email").map((t) => t.id);
    expect(email).not.toContain("identities");
    expect(email).not.toContain("networks");
    expect(email).not.toContain("interests");
    expect(email).toEqual(expect.arrayContaining(["summary", "timeline", "relations", "notes", "history"]));
  });
});

describe("identitySections", () => {
  it("separates names, accounts, contacts and dates of a person", () => {
    const sections = identitySections("person", [
      attribute("name", "full_name"),
      attribute("born", "birth_date"),
      attribute("job", "occupation"),
      relation("account", "owns_account", "out", "account"),
      relation("mail", "uses_email", "out", "email"),
      relation("friend", "knows", "out", "person"),
    ]);
    expect(sections.map((s) => [s.title, ids(s.statements)])).toEqual([
      ["Nomes e apelidos", ["name"]],
      ["Contas", ["account"]],
      ["E-mails, telefones e domínios", ["mail"]],
      ["Nascimento", ["born"]],
    ]);
  });

  it("shows who an account is attributed to, and an unexpected kind only when it has something", () => {
    const sections = identitySections("account", [
      relation("owner", "owns_account", "in", "person"),
      relation("site", "owns_domain", "out", "domain"),
    ]);
    const byTitle = new Map(sections.map((s) => [s.title, ids(s.statements)]));
    expect(byTitle.get("Titulares")).toEqual(["owner"]);
    expect(byTitle.get("E-mails, telefones e domínios")).toEqual(["site"]);
    expect(byTitle.has("Contas")).toBe(false);
  });
});

describe("networks and interests", () => {
  const statements = [
    attribute("hobby", "interest"),
    relation("a", "knows", "out", "person"),
    relation("b", "works_at", "out", "organization"),
    relation("c", "works_at", "in", "person"),
    relation("d", "knows", "in", "person"),
    relation("e", "follows", "out", "account"),
    relation("f", "lives_in", "out", "location"),
  ];

  it("keeps people and organisations, and other accounts only for an account", () => {
    expect(ids(networkStatements("person", statements))).toEqual(["a", "b", "c", "d"]);
    expect(ids(networkStatements("account", statements))).toContain("e");
  });

  it("groups by how the relation reads from the entity", () => {
    const groups = groupByRelation(networkStatements("person", statements));
    expect(groups.map((g) => [g.title, ids(g.statements)])).toEqual([
      ["conhece", ["a", "d"]],
      ["trabalha em", ["b"]],
      ["emprega", ["c"]],
    ]);
  });

  it("finds interests", () => {
    expect(ids(interestStatements(statements))).toEqual(["hobby"]);
  });
});
