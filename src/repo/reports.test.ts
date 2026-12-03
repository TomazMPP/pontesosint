import { beforeEach, describe, expect, it } from "vitest";
import { canonicalJson, sha256Hex } from "@/domain/report/canonical";
import { toHtml } from "@/domain/report/html";
import { toMarkdown } from "@/domain/report/markdown";
import { NOTHING_TO_REPORT, type BlockNode, type GraphImageNode, type ReportDoc, type SuggestionNode } from "@/domain/report/doc";
import { appendBlock } from "@/domain/report/insert";
import { ConflictError, PermissionError, type Ctx } from "./core";
import { createEvidence, deleteEvidence } from "./evidence";
import { createInvestigation } from "./investigations";
import { updateAttribute } from "./statements";
import { cites, docWith, para, reportFixture, words, type Fixture } from "./report-testing";
import { ReportBlockedError } from "./report-validate";
import {
  addedBlocks,
  addedSuggestions,
  createReport,
  deleteReport,
  DRAFT,
  exportIr,
  finalizeReport,
  getReport,
  getVersion,
  insertGraphImage,
  listExports,
  listReports,
  listVersions,
  recordExport,
  reopenReport,
  reportsCiting,
  restoreReport,
  saveDraft,
  type Report,
} from "./reports";

let f: Fixture;
let agent: Ctx;
let report: Report;

beforeEach(async () => {
  f = await reportFixture();
  agent = { db: f.db, actor: "agent:run9" };
  report = await createReport(f.user, { investigationId: f.investigation.id, title: "  Perfil de Ana " });
});

const read = async () => (await getReport(f.db, report.id))!;
const audits = () =>
  f.db.select<{ action: string; tbl: string; before: string | null; after: string | null }>(
    "SELECT action, tbl, before, after FROM audit_log WHERE row_id = ? ORDER BY id",
    [report.id],
  );
const cited = (version: number) =>
  f.db.select("SELECT evidence_id FROM report_citation WHERE report_id = ? AND version = ?", [report.id, version]);

/** The current draft plus nodes at the end of the summary. */
async function withSummary(...nodes: (BlockNode | SuggestionNode)[]): Promise<ReportDoc> {
  const { doc } = await read();
  const next = structuredClone(doc);
  next.content.content.find((s) => s.attrs.key === "summary")!.content.push(...nodes);
  return next;
}

/** Saves over what is in the database now. */
async function save(doc: ReportDoc, ctx: Ctx = f.user) {
  return saveDraft(ctx, report.id, doc, (await read()).updated_at);
}

async function finalize(note?: string) {
  return finalizeReport(f.user, report.id, (await read()).updated_at, note);
}

describe("drafts", () => {
  it("creates a draft with every section filled, and lists it", async () => {
    expect(report).toMatchObject({ title: "Perfil de Ana", status: "draft", deleted_at: null });
    expect((await read()).doc).toEqual(report.doc);
    expect(report.doc.content.content).toHaveLength(12);
    expect(await cited(DRAFT)).toEqual([{ evidence_id: f.page.id }]);
    expect(await listReports(f.db, { investigationId: f.investigation.id })).toMatchObject([
      { id: report.id, investigation_title: "Caso Ponte", last_version: 0 },
    ]);
    const other = await createInvestigation(f.user, { title: "Outra" });
    expect(await listReports(f.db, { investigationId: other.id })).toEqual([]);
    expect(await getReport(f.db, "nada")).toBeNull();
  });

  it("only a person creates a report", async () => {
    const input = { investigationId: f.investigation.id, title: "x" };
    await expect(createReport(agent, input)).rejects.toBeInstanceOf(PermissionError);
  });

  it("saves the document, the title and the cited evidence", async () => {
    const other = await createEvidence(f.user, { kind: "text", title: "Nota" });
    const doc = docWith(f.investigation.id, { summary: [para(words("x"), cites(other.id, undefined, null))] });
    await save(doc);
    expect(await read()).toMatchObject({ title: "Relatório", doc });
    expect(await cited(DRAFT)).toEqual([{ evidence_id: other.id }]);
    expect((await audits()).at(-1)).toMatchObject({
      action: "update",
      after: JSON.stringify({ title: "Relatório", doc_sha256: await sha256Hex(canonicalJson(doc)) }),
    });
  });

  it("saves a draft that cites what does not exist", async () => {
    await save(docWith(f.investigation.id, { summary: [para(words("x"), cites("nada"))] }));
    expect(await cited(DRAFT)).toEqual([]);
  });

  it("takes the hash of cited evidence once it exists", async () => {
    const ev = await createEvidence(f.user, { kind: "text", title: "Nota" });
    const doc = docWith(f.investigation.id, { summary: [para(words("x"), cites(ev.id, undefined, null))] });
    await save(doc);
    expect((await read()).doc).toEqual(doc);
    f.db.raw.prepare("UPDATE evidence SET sha256 = ? WHERE id = ?").run("c".repeat(64), ev.id);
    await save(doc);
    expect((await read()).doc.content.content[2].content[0]).toEqual(
      para(words("x"), cites(ev.id, undefined, "c".repeat(64))),
    );
  });

  it("writes nothing when nothing changed", async () => {
    const { doc, updated_at } = await read();
    const before = await audits();
    expect(await saveDraft(f.user, report.id, doc, updated_at)).toBe(updated_at);
    expect(await audits()).toEqual(before);
  });

  it("refuses a document that replaces another save", async () => {
    const seen = (await read()).updated_at;
    const at = await saveDraft(f.user, report.id, await withSummary(para(words("um"))), seen);
    expect(at > seen).toBe(true);
    expect((await read()).updated_at).toBe(at);
    const audit = await audits();
    const stale = saveDraft(f.user, report.id, await withSummary(para(words("dois"))), seen);
    await expect(stale).rejects.toBeInstanceOf(ConflictError);
    expect(canonicalJson((await read()).doc)).not.toContain("dois");
    expect(await audits()).toEqual(audit);
    await saveDraft(f.user, report.id, await withSummary(para(words("dois"))), at);
  });

  it("refuses an invalid document and one of another investigation", async () => {
    const invalid = { ...report.doc, content: { type: "doc", content: [{ type: "html" }] } } as unknown as ReportDoc;
    await expect(save(invalid)).rejects.toThrow("inválido");
    await expect(save(docWith("outra", {}))).rejects.toThrow("outra investigação");
  });

  it("deletes and restores, only by a person", async () => {
    await expect(deleteReport(agent, report.id)).rejects.toBeInstanceOf(PermissionError);
    await deleteReport(f.user, report.id);
    expect(await listReports(f.db)).toEqual([]);
    expect(await reportsCiting(f.db, f.page.id)).toEqual([]);
    expect(await listReports(f.db, { includeDeleted: true })).toHaveLength(1);
    await expect(save(await withSummary(para(words("x"))))).rejects.toThrow("excluído");
    await restoreReport(f.user, report.id);
    expect(await listReports(f.db)).toHaveLength(1);
    expect((await audits()).map((a) => a.action)).toEqual(["create", "delete", "restore"]);
  });
});

describe("what the agent writes", () => {
  const suggestion = (runId: string, ...content: BlockNode[]): SuggestionNode => ({
    type: "suggestion",
    attrs: { runId, createdAt: "2026-12-02T10:00:00.000Z", tainted: true },
    content,
  });

  it("adds suggestions of its own run", async () => {
    await save(await withSummary(suggestion("run9", para(words("proposta"), cites(f.page.id)))), agent);
    await save(await withSummary(suggestion("run9", para(words("outra")))), agent);
    expect(await read()).toMatchObject({ updated_by: "agent:run9", status: "draft" });
    await expect(finalize()).rejects.toBeInstanceOf(ReportBlockedError);
  });

  it("changes nothing else", async () => {
    await save(await withSummary(suggestion("run1", para(words("de outro run")))));
    const { doc } = await read();
    const changes: ((d: ReportDoc) => void)[] = [
      (d) => (d.meta.title = "Outro"),
      (d) => d.content.content.pop(),
      (d) => d.content.content[2].content.push(para(words("direto"))),
      (d) => d.content.content[2].content.pop(),
      (d) => d.content.content[3].content.splice(0, 1),
      (d) => d.content.content[2].content.splice(0, 1, para(words("trocado"))),
      (d) => d.content.content[2].content.push(suggestion("run1", para(words("em nome de outro")))),
      (d) => d.content.content[2].content.push(suggestion("run9", graph)),
      (d) => d.content.content.find((s) => s.attrs.key === "graph")!.content.push(graph),
      (d) => (d.content.content.find((s) => s.attrs.key === "graph")!.content = [graph]),
    ];
    const graph: BlockNode = {
      type: "graphImage",
      attrs: { canvasId: "c", viewport: { x: 0, y: 0, zoom: 1 }, assetSha256: "a".repeat(64), caption: "" },
    };
    for (const change of changes) {
      const next = structuredClone(doc);
      change(next);
      await expect(save(next, agent)).rejects.toBeInstanceOf(PermissionError);
    }
    expect((await read()).doc).toEqual(doc);
  });

  it("points only to what exists in the investigation", async () => {
    const outside = await createEvidence(f.user, { kind: "text", title: "Fora" });
    const bad: BlockNode[] = [
      para(words("x"), cites("nada")),
      para(words("x"), cites(outside.id)),
      para(words("x"), cites(f.page.id, { table: "attribute", id: "nada" })),
      { type: "entityCard", attrs: { entityId: "nada", fields: [] } },
      { type: "timeline", attrs: { items: [{ table: "relation", id: "nada" }] } },
      { type: "evidenceTable", attrs: { evidenceIds: ["nada"], columns: ["ref"] } },
      { type: "keyJudgment", attrs: { likelihood: "likely", confidence: "low", basis: ["nada"] } },
    ];
    for (const node of bad) {
      await expect(save(await withSummary(suggestion("run9", node)), agent)).rejects.toThrow("não existe");
    }
    expect((await read()).updated_by).toBe("user");
  });

  it("does not finalize, reopen, export or delete", async () => {
    const seen = (await read()).updated_at;
    await expect(finalizeReport(agent, report.id, seen)).rejects.toBeInstanceOf(PermissionError);
    await expect(reopenReport(agent, report.id)).rejects.toBeInstanceOf(PermissionError);
    const file = { reportId: report.id, version: 0, format: "md" as const, sha256: "a".repeat(64) };
    await expect(recordExport(agent, file)).rejects.toBeInstanceOf(PermissionError);
  });
});

describe("canvas pictures", () => {
  const image = (caption: string) => ({
    canvasId: "c1",
    viewport: { x: 10, y: -5, zoom: 0.5 },
    assetSha256: "b".repeat(64),
    caption,
  });
  const graphOf = (doc: ReportDoc) => doc.content.content.find((s) => s.attrs.key === "graph")!.content;

  it("go to the end of the graph section, in place of the line that says nothing", async () => {
    expect(graphOf((await read()).doc)).toEqual([para(words(NOTHING_TO_REPORT))]);
    await insertGraphImage(f.user, report.id, image("um"));
    await insertGraphImage(f.user, report.id, image("dois"));
    const graph = graphOf((await read()).doc);
    expect(graph.map((n) => n.type === "graphImage" && n.attrs.caption)).toEqual(["um", "dois"]);
    expect(graph[0]).toMatchObject({ type: "graphImage", attrs: { id: expect.any(String), ...image("um") } });
    expect(await read()).toMatchObject({ updated_by: "user", status: "draft" });
    expect((await audits()).map((a) => a.action)).toEqual(["create", "update", "update"]);
  });

  it("go only into a draft that is not deleted", async () => {
    await finalize();
    await expect(insertGraphImage(f.user, report.id, image("x"))).rejects.toBeInstanceOf(PermissionError);
    await reopenReport(f.user, report.id);
    await deleteReport(f.user, report.id);
    await expect(insertGraphImage(f.user, report.id, image("x"))).rejects.toThrow("excluído");
  });

  it("are what an open editor takes in, and never a suggestion", () => {
    const before = docWith("i1", { summary: [para(words("a"))], graph: [para(words(NOTHING_TO_REPORT))] });
    const picture: GraphImageNode = { type: "graphImage", attrs: image("um") };
    const after = appendBlock(before, "graph", picture);
    expect(addedBlocks(before, after)).toEqual([{ section: "graph", node: picture }]);
    expect(addedSuggestions(before, after)).toBeNull();
    // Dropping the line that says nothing is a change of its own, and so is typed text.
    expect(addedBlocks(before, docWith("i1", { summary: [para(words("a"))] }))).toBeNull();
    const typed = docWith("i1", { summary: [para(words("a"))], graph: [para(words("texto"))] });
    expect(addedBlocks(before, typed)).toBeNull();
    const more = docWith("i1", { summary: [para(words("a")), para(words("b"))], graph: [picture] });
    expect(addedBlocks(before, more)).toBeNull();
  });
});

describe("versions", () => {
  it("freezes the document, the values and their hash", async () => {
    expect(await finalize(" primeira ")).toBe(1);
    expect(await read()).toMatchObject({ status: "final" });
    expect(await listVersions(f.db, report.id)).toMatchObject([{ version: 1, note: "primeira" }]);
    const { snapshot, sha256 } = await getVersion(f.db, report.id, 1);
    expect(sha256).toBe(await sha256Hex(canonicalJson(snapshot)));
    expect(snapshot.doc).toEqual(report.doc);
    expect(snapshot.resolved).toMatchObject({ version: 1, draft: false, reportId: report.id });
    expect(await cited(1)).toEqual([{ evidence_id: f.page.id }]);
    expect(await reportsCiting(f.db, f.page.id)).toEqual([
      { report_id: report.id, title: "Perfil de Ana", version: 0 },
      { report_id: report.id, title: "Perfil de Ana", version: 1 },
    ]);
  });

  it("does not finalize with a broken citation", async () => {
    await deleteEvidence(f.user, f.page.id);
    await save(await withSummary(para(words("x"), cites(f.page.id))));
    await expect(finalize()).rejects.toThrow("foi excluída");
    expect(await listVersions(f.db, report.id)).toEqual([]);
    expect((await read()).status).toBe("draft");
  });

  it("does not finalize over a save nobody saw", async () => {
    const seen = (await read()).updated_at;
    await save(await withSummary(para(words("novo"))));
    await expect(finalizeReport(f.user, report.id, seen)).rejects.toBeInstanceOf(ConflictError);
    expect(await listVersions(f.db, report.id)).toEqual([]);
  });

  it("does not edit a final report, and reopens it as a new revision", async () => {
    await finalize();
    const doc = await withSummary(para(words("depois")));
    await expect(save(doc)).rejects.toBeInstanceOf(PermissionError);
    await expect(finalize()).rejects.toBeInstanceOf(PermissionError);
    await reopenReport(f.user, report.id);
    expect(await read()).toMatchObject({ status: "draft", doc: report.doc });
    await save(doc);
    expect(await finalize()).toBe(2);
    expect((await listVersions(f.db, report.id)).map((v) => v.version)).toEqual([2, 1]);
    expect((await getVersion(f.db, report.id, 1)).snapshot.doc).toEqual(report.doc);
  });

  it("prints a version the same way after the database changed", async () => {
    await finalize();
    const before = await exportIr(f.db, report.id, 1);
    await updateAttribute(f.user, f.city.id, { value: "Olinda" });
    const after = await exportIr(f.db, report.id, 1);
    expect(toMarkdown(after)).toBe(toMarkdown(before));
    expect(toHtml(after, new Map())).toBe(toHtml(before, new Map()));
    expect(toMarkdown(after)).toContain("Recife");
  });

  it("says when cited evidence was deleted after the version", async () => {
    await finalize();
    await deleteEvidence(f.user, f.page.id);
    const ir = await exportIr(f.db, report.id, 1);
    expect(toMarkdown(ir)).toMatch(/excluída em \d\d\/\d\d\/\d{4} \d\d:\d\d UTC, depois da finalização/);
  });

  it("refuses a version that does not match its hash", async () => {
    await finalize();
    f.db.raw.exec("DROP TRIGGER report_version_immutable");
    f.db.raw.exec("UPDATE report_version SET doc = replace(doc, 'Recife', 'Olinda')");
    await expect(exportIr(f.db, report.id, 1)).rejects.toThrow("não confere com o hash");
    await expect(reopenReport(f.user, report.id)).rejects.toThrow("não confere com o hash");
    await expect(getVersion(f.db, report.id, 7)).rejects.toThrow("não existe");
  });
});

describe("exports", () => {
  it("exports a draft as a draft, and blocks broken citations", async () => {
    expect(await exportIr(f.db, report.id, DRAFT)).toMatchObject({ draft: true, version: 0 });
    await save(await withSummary(para(words("x"), cites("nada"))));
    await expect(exportIr(f.db, report.id, DRAFT)).rejects.toBeInstanceOf(ReportBlockedError);
  });

  it("records each file", async () => {
    await finalize();
    const file = { reportId: report.id, version: 1, format: "pdf" as const, sha256: "b".repeat(64) };
    await recordExport(f.user, file);
    expect(await listExports(f.db, report.id)).toMatchObject([
      { report_id: report.id, version: 1, format: "pdf", sha256: "b".repeat(64) },
    ]);
  });
});
