import { beforeEach, describe, expect, it } from "vitest";
import { ATTRIBUTE_PROPS } from "@/domain/model";
import { WMN_ATTRIBUTION } from "@/domain/report/attribution";
import {
  inlineText,
  parseReportDoc,
  SECTION_KEYS,
  walk,
  type BlockNode,
  type ReportDoc,
  type SectionKey,
  type SuggestionNode,
} from "@/domain/report/doc";
import { toHtml } from "@/domain/report/html";
import type { IRBlock, IRTable, ReportIR } from "@/domain/report/ir";
import { toMarkdown } from "@/domain/report/markdown";
import { insertStmt, newId, type Ctx } from "./core";
import { createEntity } from "./entities";
import { cite, createEvidence, deleteEvidence, setSourceReliability } from "./evidence";
import { addSignal, proposeMatch } from "./matches";
import { createNote, deleteNote, reviewNote } from "./notes";
import { ATTRIBUTE_CLAUSE, buildInitialDoc } from "./report-initial";
import { ORIGIN_TEXT, resolveReport, REVIEW_TEXT } from "./report-resolve";
import { cites, docWith, HASH, para, reportFixture, wmnRun, words, type Fixture } from "./report-testing";
import { validateReport } from "./report-validate";
import { addAttribute, addRelation, deleteAttribute, retractAttribute, reviewAttribute, updateAttribute } from "./statements";

let f: Fixture;
let agent: Ctx;

beforeEach(async () => {
  f = await reportFixture();
  agent = { db: f.db, actor: "agent:run9" };
});

type Sections = Partial<Record<SectionKey, (BlockNode | SuggestionNode)[]>>;

async function issues(sections: Sections) {
  return validateReport(f.db, docWith(f.investigation.id, sections));
}
async function codes(sections: Sections) {
  return (await issues(sections)).map((i) => `${i.level}:${i.code}`);
}
function resolve(doc: ReportDoc): Promise<ReportIR> {
  return resolveReport(f.db, doc, { reportId: "r1", version: 1, date: "2026-12-02T10:00:00.000Z" });
}
function blocksOf(ir: ReportIR, key: SectionKey): IRBlock[] {
  return ir.sections.find((s) => s.key === key)!.blocks;
}
const city = () => ({ table: "attribute" as const, id: f.city.id });
const newEvidence = (title: string, sha256: string | null = HASH) =>
  createEvidence(f.user, { kind: "text", title, sha256, investigationId: f.investigation.id });

describe("validator: what blocks", () => {
  it("passes a statement that rests on evidence of the investigation", async () => {
    expect(await issues({ profile: [para(words("Vive em Recife"), cites(f.page.id, city()))] })).toEqual([]);
  });

  it("evidence that does not exist or was deleted", async () => {
    expect(await codes({ summary: [para(cites("nada"))] })).toEqual(["block:evidence_missing"]);
    await deleteEvidence(f.user, f.page.id);
    expect(await codes({ summary: [para(cites(f.page.id))] })).toEqual(["block:evidence_deleted"]);
    const table: BlockNode = { type: "evidenceTable", attrs: { evidenceIds: [f.page.id], columns: ["title"] } };
    expect(await codes({ evidence: [table] })).toEqual(["block:evidence_deleted"]);
  });

  it("a statement that was retracted, rejected or is gone", async () => {
    const sections = { summary: [para(cites(f.page.id, city()))] };
    await retractAttribute(f.user, f.city.id, "engano");
    expect(await codes(sections)).toEqual(["block:statement_retracted"]);
    await deleteAttribute(f.user, f.city.id);
    expect(await codes(sections)).toEqual(["block:statement_missing", "warning:statement_unlinked"]);

    const proposed = await addAttribute(agent, {
      entityId: f.ana.id,
      prop: "bio",
      value: "x",
      evidenceIds: [f.page.id],
    });
    await reviewAttribute(f.user, proposed.id, "rejected");
    const ref = { table: "attribute" as const, id: proposed.id };
    expect(await codes({ summary: [para(cites(f.page.id, ref))] })).toEqual(["block:statement_rejected"]);
  });

  it("a note that was rejected or deleted", async () => {
    const note = await createNote(agent, { investigationId: f.investigation.id, title: "n", body: "n" });
    await cite(f.user, { evidenceId: f.page.id, targetType: "note", targetId: note.id });
    const sections = { summary: [para(cites(f.page.id, { table: "note", id: note.id }))] };
    expect(await codes(sections)).toEqual(["warning:statement_pending"]);
    await reviewNote(f.user, note.id, "rejected");
    expect(await codes(sections)).toEqual(["block:statement_rejected"]);
    await deleteNote(f.user, note.id);
    expect(await codes(sections)).toEqual(["block:statement_missing"]);
  });

  it("a hash that is not the one that was cited", async () => {
    const sections = { summary: [para(cites(f.page.id, undefined, "b".repeat(64)))] };
    expect(await codes(sections)).toEqual(["block:hash_mismatch"]);
  });

  it("a judgment without a base, or with a broken one", async () => {
    const judgment = (basis: string[]): Sections => ({
      summary: [{ type: "keyJudgment", attrs: { likelihood: "likely", confidence: "low", basis } }],
    });
    expect(await codes(judgment([]))).toEqual(["block:judgment_without_basis"]);
    expect(await codes(judgment(["nada"]))).toEqual(["block:evidence_missing"]);
    expect(await codes(judgment([f.page.id]))).toEqual([]);
  });

  it("a suggestion nobody decided, without looking inside it", async () => {
    const suggestion: SuggestionNode = {
      type: "suggestion",
      attrs: { runId: "run9", createdAt: "2026-12-02T10:00:00.000Z", tainted: false },
      content: [para(cites("nada"))],
    };
    expect(await issues({ summary: [para(words("a")), suggestion] })).toMatchObject([
      { level: "block", code: "suggestion_open", section: "summary", path: [2, 1] },
    ]);
  });

  it("a section that is missing", async () => {
    const doc = docWith(f.investigation.id, {});
    doc.content.content = doc.content.content.filter((s) => !["cover", "scope", "graph"].includes(s.attrs.key));
    expect(await validateReport(f.db, doc)).toMatchObject([{ code: "section_missing", section: "graph", path: [] }]);
  });

  it("says where the broken citation is", async () => {
    const list: BlockNode = {
      type: "bulletList",
      content: [
        { type: "listItem", content: [para(words("a"), cites(f.page.id))] },
        { type: "listItem", content: [para(words("b"), cites("nada"))] },
      ],
    };
    expect(await issues({ networks: [para(), list] })).toMatchObject([{ section: "networks", path: [5, 1, 1, 0, 1] }]);
  });
});

describe("validator: what it warns about", () => {
  it("evidence without a hash", async () => {
    const ev = await newEvidence("Sem cópia", null);
    expect(await codes({ summary: [para(cites(ev.id, undefined, null))] })).toEqual(["warning:evidence_without_hash"]);
  });

  it("a statement nobody reviewed", async () => {
    const proposed = await addAttribute(agent, {
      entityId: f.ana.id,
      prop: "bio",
      value: "x",
      evidenceIds: [f.page.id],
    });
    const ref = { table: "attribute" as const, id: proposed.id };
    expect(await codes({ summary: [para(cites(f.page.id, ref))] })).toEqual(["warning:statement_pending"]);
  });

  it("evidence outside the investigation or not linked to the statement", async () => {
    const outside = await createEvidence(f.user, { kind: "text", title: "Fora", sha256: HASH });
    expect(await codes({ summary: [para(cites(outside.id, city()))] })).toEqual([
      "warning:evidence_outside",
      "warning:statement_unlinked",
    ]);
  });

  it("a paragraph without a citation, only where statements live", async () => {
    const sections: Sections = {};
    for (const key of SECTION_KEYS) sections[key] = [para(words("Algo")), para(words("Nada a relatar.")), para()];
    const found = (await issues(sections)).map((i) => [i.code, i.section]);
    const cited = ["profile", "identities", "networks", "interests", "timeline", "inconsistencies", "unconfirmed"];
    expect(found).toEqual(cited.map((key) => ["paragraph_without_citation", key]));
  });

  it("a card or an event whose entity is gone", async () => {
    const card: BlockNode = { type: "entityCard", attrs: { entityId: "nada", fields: [] } };
    const timeline: BlockNode = { type: "timeline", attrs: { items: [{ table: "entity", id: "nada" }] } };
    expect(await codes({ profile: [card], timeline: [timeline] })).toEqual([
      "warning:item_missing",
      "warning:item_missing",
    ]);
  });

  it("an account in Identidades that only WhatsMyName points to", async () => {
    const { account, owns, capture } = await wmnAccount();
    const sections = {
      identities: [para(words("Conta"), cites(capture.id, { table: "relation", id: owns.id }))],
    };
    expect(await codes(sections)).toEqual(["warning:wmn_only_account"]);
    const backed = await addAttribute(f.user, {
      entityId: account.id,
      prop: "display_name",
      value: "Ana",
      evidenceIds: [f.page.id],
    });
    expect(await codes(sections)).toEqual([]);
    await retractAttribute(f.user, backed.id, "engano");
    expect(await codes(sections)).toEqual(["warning:wmn_only_account"]);
  });

  it("names the WhatsMyName-only account with its platform", async () => {
    const { owns, capture } = await wmnAccount("github");
    const sections = {
      identities: [para(words("Conta"), cites(capture.id, { table: "relation", id: owns.id }))],
    };
    expect((await issues(sections)).map((i) => i.message)).toEqual([
      'A conta "ana@exemplo (GitHub)" só tem a busca de nome de usuário como base; deixe em "Pontos não confirmados"',
    ]);
  });
});

/** An account that a WhatsMyName run found, linked by a person to the subject. */
async function wmnAccount(platform?: string) {
  const tool = await wmnRun(f.db, f.investigation.id);
  const { entity: account } = await createEntity(tool, {
    type: "account",
    label: "ana@exemplo",
    data: platform === undefined ? undefined : { platform },
    investigationId: f.investigation.id,
  });
  const capture = await createEvidence(tool, {
    kind: "tool_output",
    title: "Resposta do site",
    sha256: HASH,
    investigationId: f.investigation.id,
  });
  await f.db.batch([
    insertStmt("tool_result", {
      id: newId(),
      run_id: "run1",
      site: "Exemplo",
      outcome: "found",
      evidence_id: capture.id,
      entity_id: account.id,
      created_at: "2026-11-30T09:01:00.000Z",
    }),
  ]);
  const owns = await addRelation(f.user, {
    sourceId: f.ana.id,
    targetId: account.id,
    type: "owns_account",
    investigationId: f.investigation.id,
    evidenceIds: [capture.id],
  });
  return { account, owns, capture };
}

describe("resolver", () => {
  it("keeps the report's words for origin and review when the screens' labels change", () => {
    expect(ORIGIN_TEXT).toEqual({ user: "manual", agent: "agente", tool: "ferramenta", import: "importação" });
    expect(REVIEW_TEXT).toEqual({ pending: "pendente de revisão", accepted: "aceita", rejected: "rejeitada" });
  });

  it("numbers evidence by its first citation, and the appendix follows", async () => {
    const [a, b, c] = [await newEvidence("A"), await newEvidence("B"), await newEvidence("C")];
    const doc = docWith(f.investigation.id, {
      summary: [para(words("x"), cites(c.id)), para(words("y"), cites(a.id), cites(c.id))],
      profile: [{ type: "keyJudgment", attrs: { likelihood: "likely", confidence: "high", basis: [b.id, a.id] } }],
    });
    const ir = await resolve(doc);
    expect(ir.sources.map((s) => [s.n, s.title])).toEqual([
      [1, "C"],
      [2, "A"],
      [3, "B"],
    ]);
    expect(blocksOf(ir, "summary")[1]).toMatchObject({
      inlines: [{ type: "text" }, { n: 2, first: true }, { n: 1, first: false }],
    });
    expect(blocksOf(ir, "profile")[0]).toMatchObject({
      lead: "Avaliamos como provável (55 a 80%) que",
      confidence: "alta",
      basis: [{ n: 3, first: true }, { text: ", " }, { n: 2, first: false }],
    });
    const md = toMarkdown(ir);
    expect(md.match(/### \\\[E-\d\\\]/g)).toEqual(["### \\[E-1\\]", "### \\[E-2\\]", "### \\[E-3\\]"]);
  });

  it("shows status, confidence, date, origin, review and source of a card row", async () => {
    await updateAttribute(f.user, f.city.id, { confidence: 70, validFrom: "2024-05" });
    const card: BlockNode = { type: "entityCard", attrs: { entityId: f.ana.id, fields: ["location"] } };
    const table = blocksOf(await resolve(docWith(f.investigation.id, { profile: [card] })), "profile")[1] as IRTable;
    const cells = table.rows[0].map((cell) => cell.map((i) => ("text" in i ? i.text : i.type)).join(""));
    expect(cells).toEqual(["Localização", "Recife", "status, confiança 70%", "desde 05/2024", "manual, aceita", "ref"]);
  });

  it("heads a card with its kind, and an account's platform in the same parenthesis", async () => {
    const account = async (ctx: Ctx, data: Record<string, unknown>) => {
      const { entity } = await createEntity(ctx, {
        type: "account",
        label: "@ana",
        data,
        investigationId: f.investigation.id,
      });
      return entity.id;
    };
    const ids = [f.ana.id, await account(f.user, { platform: "github" }), await account(agent, { platform: "gitlab" })];
    ids.push(await account(f.user, {}));
    const cards: BlockNode[] = ids.map((entityId) => ({ type: "entityCard", attrs: { entityId, fields: [] } }));
    const ir = await resolve(docWith(f.investigation.id, { profile: cards }));
    const headings = blocksOf(ir, "profile").filter((b) => b.type === "heading");
    const text = (b: IRBlock) => ("inlines" in b ? b.inlines.map((i) => ("text" in i ? i.text : "")).join("") : "");
    expect(headings.map(text)).toEqual([
      "Ana (pessoa)",
      "@ana (conta, GitHub)",
      "@ana (conta, GitLab, pendente de revisão)",
      "@ana (conta)",
    ]);
  });

  it("leaves what nobody accepted out of cards and suggestions out of the text", async () => {
    await addAttribute(agent, { entityId: f.ana.id, prop: "location", value: "Olinda" });
    const doc = docWith(f.investigation.id, {
      profile: [
        { type: "entityCard", attrs: { entityId: f.ana.id, fields: ["location"] } },
        {
          type: "suggestion",
          attrs: { runId: "run9", createdAt: "2026-12-02T10:00:00.000Z", tainted: true },
          content: [para(words("proposta"))],
        },
      ],
    });
    const out = JSON.stringify(await resolve(doc));
    expect(out).not.toContain("Olinda");
    expect(out).not.toContain("proposta");
  });

  it("describes each source in the appendix", async () => {
    await setSourceReliability(f.user, f.page.source_id!, "B");
    const doc = docWith(f.investigation.id, { summary: [para(words("x"), cites(f.page.id, city()))] });
    const md = toMarkdown(await resolve(doc));
    for (const text of ["Perfil público", "https://exemplo.org/ana", "30/11/2026 10:00 UTC", `SHA-256 ${HASH}`]) {
      expect(md).toContain(text);
    }
    expect(md).toContain("Ana, Localização: Recife");
    expect(md).toContain("[^E-1]: Perfil público. exemplo.org. Coletada em 30/11/2026 10:00 UTC.");
  });

  it("orders the timeline by date, undated last", async () => {
    const add = (value: string, validFrom: string | null) =>
      addAttribute(f.user, { entityId: f.ana.id, prop: "employer", value, validFrom });
    const rows = [await add("sem data", null), await add("2020", "2020-01-02"), await add("2018", "2018")];
    const items = rows.map((r) => ({ table: "attribute" as const, id: r.id }));
    const doc = docWith(f.investigation.id, { timeline: [{ type: "timeline", attrs: { items } }] });
    const table = blocksOf(await resolve(doc), "timeline")[0] as IRTable;
    expect(table.rows.map((r) => (r[0][0] as { text: string }).text)).toEqual(["2018", "02/01/2020", "sem data"]);
  });

  it("gives the same files for the same content, byte for byte", async () => {
    const doc = await buildInitialDoc(f.db, f.investigation.id, "Perfil");
    const [one, two] = [await resolve(doc), await resolve(parseReportDoc(JSON.parse(JSON.stringify(doc))))];
    expect(toMarkdown(one)).toBe(toMarkdown(two));
    expect(toHtml(one, new Map())).toBe(toHtml(two, new Map()));
  });
});

describe("WhatsMyName attribution", () => {
  const attributions = async (sections: Sections) =>
    (await resolve(docWith(f.investigation.id, sections))).attributions;

  it("is absent without its data", async () => {
    await wmnAccount();
    expect(await attributions({ summary: [para(words("x"), cites(f.page.id, city()))] })).toEqual([]);
  });

  it("appears with evidence of a run, and marks it in the appendix", async () => {
    const { capture } = await wmnAccount();
    const ir = await resolve(docWith(f.investigation.id, { summary: [para(words("x"), cites(capture.id))] }));
    expect(ir.attributions).toEqual([WMN_ATTRIBUTION]);
    expect(ir.sources[0].fields.at(-1)).toMatchObject({ label: "Dataset" });
    expect(toMarkdown(ir)).toContain("Attribution-ShareAlike");
    expect(toHtml(ir, new Map())).toContain("https://creativecommons.org/licenses/by-sa/4.0/");
  });

  it("appears with evidence derived from its evidence", async () => {
    const first = await createEvidence(f.user, { kind: "api_response", title: "Resposta", tool: "wmn" });
    const second = await createEvidence(f.user, { kind: "text", title: "Trecho", derivedFrom: first.id });
    const third = await createEvidence(f.user, { kind: "text", title: "Trecho do trecho", derivedFrom: second.id });
    expect(await attributions({ summary: [para(words("x"), cites(third.id))] })).toHaveLength(1);
  });

  it("appears with a row the run wrote", async () => {
    const { account } = await wmnAccount();
    const card: BlockNode = { type: "entityCard", attrs: { entityId: account.id, fields: [] } };
    expect(await attributions({ unconfirmed: [card] })).toHaveLength(1);
  });
});

describe("first document", () => {
  const build = () => buildInitialDoc(f.db, f.investigation.id, "Perfil");
  const textOf = (doc: ReportDoc, key: SectionKey) => {
    const parts: string[] = [];
    walk(doc.content.content.filter((s) => s.attrs.key === key), (node) => {
      if (node.type === "paragraph" || node.type === "heading") parts.push(inlineText(node.content));
    });
    return parts.join("\n");
  };

  it("has the cover, the scope and the ten sections, from real data", async () => {
    await wmnRun(f.db, f.investigation.id);
    const doc = parseReportDoc(await build());
    expect(doc.content.content.map((s) => s.attrs.key)).toEqual([...SECTION_KEYS]);
    expect(doc.meta).toEqual({ title: "Perfil", investigationId: f.investigation.id });
    const scope = textOf(doc, "scope");
    expect(scope).toContain("Finalidade: Checar um perfil");
    expect(scope).toContain("1 evidência na investigação, coletada em 30/11/2026 10:00 UTC.");
    expect(scope).toContain("busca de nome de usuário, 1 execução");
    expect(textOf(doc, "summary")).toContain("sobre Ana");
    expect(doc.content.content.find((s) => s.attrs.key === "profile")!.content).toEqual([
      { type: "entityCard", attrs: { entityId: f.ana.id, fields: ["location"] } },
    ]);
    expect(textOf(doc, "graph")).toBe("Nada a relatar.");
    expect(textOf(doc, "unconfirmed")).toContain('Segundo exemplo.org, a localização de Ana é "Recife".');
    expect((await validateReport(f.db, doc)).filter((i) => i.level === "block")).toEqual([]);
    const ir = await resolve(doc);
    expect(ir.sections.map((s) => s.number)).toEqual([null, null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(ir.sources.map((s) => s.evidenceId)).toEqual([f.page.id]);
  });

  it("works for an investigation with nothing in it", async () => {
    f.db.raw.exec("DELETE FROM investigation_entity; DELETE FROM investigation_evidence");
    const doc = await build();
    for (const key of SECTION_KEYS) {
      if (!["cover", "scope", "summary"].includes(key)) expect(textOf(doc, key)).toBe("Nada a relatar.");
    }
    expect(textOf(doc, "scope")).toContain("0 evidências na investigação.");
  });

  it("uses the wording of each status", async () => {
    const add = (status: "fact" | "inference" | "hypothesis", value: string) =>
      addAttribute(f.user, {
        entityId: f.ana.id,
        prop: "interest",
        value,
        status,
        investigationId: f.investigation.id,
        evidenceIds: [f.page.id],
      });
    await add("fact", "vela");
    await add("inference", "pesca");
    await add("hypothesis", "xadrez");
    const doc = await build();
    expect(textOf(doc, "interests").split("\n")).toEqual([
      'Ana se interessa por "vela". ',
      'Inferimos que Ana se interessa por "pesca". ',
    ]);
    expect(textOf(doc, "unconfirmed")).toContain('Hipótese: Ana se interessa por "xadrez".');
  });

  it("has a clause for every attribute property", () => {
    for (const { prop } of ATTRIBUTE_PROPS) {
      const clause = ATTRIBUTE_CLAUSE[prop]?.("Ana", '"x"');
      expect(clause, prop).toMatch(/Ana/);
      expect(clause, prop).toMatch(/"x"/);
    }
  });

  it("keeps what nobody reviewed and what rests on one source out of the body", async () => {
    await addAttribute(agent, {
      entityId: f.ana.id,
      prop: "interest",
      value: "golfe",
      investigationId: f.investigation.id,
      evidenceIds: [f.page.id],
    });
    const doc = await build();
    expect(textOf(doc, "interests")).toBe("Nada a relatar.");
    expect(textOf(doc, "unconfirmed")).toMatch(/Itens ainda não revisados\nSegundo exemplo.org, Ana se interessa por "golfe"/);
  });

  it("lists contradictions and conflicting values", async () => {
    const against = await newEvidence("Outra página");
    await cite(f.user, { evidenceId: against.id, targetType: "attribute", targetId: f.city.id, stance: "contradicts" });
    for (const value of ["1990-01-01", "1991-01-01"]) {
      await addAttribute(f.user, {
        entityId: f.ana.id,
        prop: "birth_date",
        value,
        investigationId: f.investigation.id,
        evidenceIds: [f.page.id],
      });
    }
    const out = textOf(await build(), "inconsistencies");
    expect(out).toContain('Há evidência contra a afirmação: a localização de Ana é "Recife".');
    expect(out).toContain('Ana tem valores diferentes para data de nascimento: "1990-01-01" ; "1991-01-01"');
  });

  it("puts accounts that only WhatsMyName found under Pontos não confirmados", async () => {
    await wmnAccount();
    const doc = await build();
    expect(textOf(doc, "identities")).toBe("Nada a relatar.");
    expect(textOf(doc, "unconfirmed")).toContain("Conta ana@exemplo: a única base é a busca de nome de usuário.");
    expect((await resolve(doc)).attributions).toEqual([WMN_ATTRIBUTION]);
  });

  it("names a WhatsMyName-only account with its platform in the first draft", async () => {
    await wmnAccount("github");
    const doc = await build();
    expect(textOf(doc, "unconfirmed")).toContain("Conta ana@exemplo (GitHub): a única base é a busca de nome de usuário.");
  });

  it("shows identity comparisons with the signals for and against", async () => {
    const { entity: other } = await createEntity(f.user, {
      type: "person",
      label: "Ana B",
      investigationId: f.investigation.id,
    });
    const [a_id, b_id] = [f.ana.id, other.id].sort();
    const match = {
      id: "m1",
      a_id,
      b_id,
      judgement: "unsure",
      tier: "possible",
      proposed_by: "user",
      created_at: "2026-12-01T10:00:00.000Z",
    };
    const signal = (id: string, direction: string, name: string) =>
      insertStmt("match_signal", {
        id,
        judgement_id: "m1",
        signal: name,
        direction,
        weight: 1,
        evidence_id: f.page.id,
      });
    await f.db.batch([
      insertStmt("match_judgement", match),
      signal("s1", "for", "same_username"),
      signal("s2", "against", "location_conflict"),
      signal("s3", "against", "different_platform_id"),
      signal("s4", "against", "other_city"),
    ]);
    const doc = await build();
    // As the review names them, lower-case mid-sentence; a kind without words keeps its own.
    expect(textOf(doc, "identities")).toMatch(
      /Comparações de identidade\n.*\nA favor, mesmo nome de usuário\. \nContra, localizações diferentes\. \nContra, IDs de plataforma diferentes\. \nContra, other city\. /,
    );
    expect(textOf(doc, "inconsistencies")).toMatch(/Sinal contra Ana(?: B)? e Ana(?: B)?, localizações diferentes\. /);
  });

  it("says which signals a machine reported, as the review does", async () => {
    const { entity: other } = await createEntity(f.user, {
      type: "person",
      label: "Ana B",
      investigationId: f.investigation.id,
    });
    const pair = { aId: f.ana.id, bId: other.id };
    await proposeMatch(agent, { ...pair, signals: [{ direction: "for", strength: "medium", detail: "Mesma foto" }] });
    await addSignal(agent, pair, { direction: "against", strength: "weak", detail: "Mora longe", signal: "other_city" });
    const doc = await build();
    const identities = textOf(doc, "identities");
    expect(identities).toContain("A favor, relatado pelo agente: Mesma foto.");
    expect(identities).toContain("Contra, other city, relatado pelo agente: Mora longe.");
    expect(identities).not.toContain("manual");
    expect(textOf(doc, "inconsistencies")).toMatch(/Sinal contra Ana(?: B)? e Ana(?: B)?, other city, relatado pelo agente/);
  });

  it("names a computed kind a machine reported by who reported it alone", async () => {
    const { entity: other } = await createEntity(f.user, {
      type: "person",
      label: "Ana B",
      investigationId: f.investigation.id,
    });
    const pair = { aId: f.ana.id, bId: other.id };
    await proposeMatch(agent, { ...pair, signals: [{ direction: "for", strength: "medium", detail: "Mesma foto" }] });
    // Only the comparison of two records produces this kind; reported, it is stored as manual.
    await addSignal(agent, pair, {
      direction: "against",
      strength: "weak",
      detail: "Mora longe",
      signal: "location_conflict",
    });
    const identities = textOf(await build(), "identities");
    expect(identities).toContain("Contra, relatado pelo agente: Mora longe.");
    expect(identities).not.toContain("localizações diferentes");
  });

  it("names a person's own signal as the review does", async () => {
    const { entity: other } = await createEntity(f.user, {
      type: "person",
      label: "Ana B",
      investigationId: f.investigation.id,
    });
    await addSignal(f.user, { aId: f.ana.id, bId: other.id }, { direction: "for", strength: "strong", detail: "Ela confirmou" });
    const identities = textOf(await build(), "identities");
    expect(identities).toContain("A favor, registrado à mão: Ela confirmou.");
    expect(identities).not.toContain("manual");
  });

  it("names each account with its platform, in the draft and the report", async () => {
    const account = async (platform: string) => {
      const { entity } = await createEntity(f.user, {
        type: "account",
        label: "@ana",
        data: { platform },
        investigationId: f.investigation.id,
      });
      await addRelation(f.user, {
        sourceId: f.ana.id,
        targetId: entity.id,
        type: "owns_account",
        investigationId: f.investigation.id,
        evidenceIds: [f.page.id],
      });
      return entity;
    };
    const github = await account("github");
    await account("gitlab");
    const doc = await build();
    const identities = textOf(doc, "identities");
    expect(identities).toContain("@ana (GitHub)");
    expect(identities).toContain("@ana (GitLab)");
    const card: BlockNode = { type: "entityCard", attrs: { entityId: github.id, fields: [] } };
    const ir = await resolve(docWith(f.investigation.id, { profile: [card] }));
    expect(blocksOf(ir, "profile")[0]).toMatchObject({ inlines: [{ text: "@ana (conta, GitHub)" }] });
    expect(JSON.stringify(await resolve(doc))).toContain("Ana possui a conta @ana (GitLab)");
  });

  it("carries hypotheses from the notes", async () => {
    const note = (title: string, hypothesisState: "open" | "refuted") =>
      createNote(f.user, {
        investigationId: f.investigation.id,
        kind: "hypothesis",
        title,
        body: "",
        hypothesisState,
      });
    await note("Mora fora", "open");
    await note("Trabalha lá", "refuted");
    const doc = await build();
    expect(textOf(doc, "unconfirmed")).toContain("Hipótese em aberto: Mora fora");
    expect(textOf(doc, "inconsistencies")).toContain("Hipótese refutada: Trabalha lá");
  });
});
