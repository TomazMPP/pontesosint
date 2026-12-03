import { beforeEach, describe, expect, it } from "vitest";
import type { SuggestionNode } from "@/domain/report/doc";
import type { Statement } from "@/lib/db/driver";
import { listToolCalls, mustGetRun } from "@/repo/agent";
import { createEntity } from "@/repo/entities";
import { createEvidence } from "@/repo/evidence";
import { createInvestigation } from "@/repo/investigations";
import { acceptedSections } from "@/repo/report-data";
import { createReport, getReport, saveDraft } from "@/repo/reports";
import { addAttribute } from "@/repo/statements";
import { calls, Harness, says, type Turn } from "./testing";

const HASH = "c".repeat(64);

let h: Harness;
let inv: string;
let reportId: string;
let ana: string;
let page: string;
let city: string;

beforeEach(async () => {
  h = new Harness();
  inv = (await createInvestigation(h.user, { title: "Caso" })).id;
  ana = (await createEntity(h.user, { type: "person", label: "Ana", investigationId: inv })).entity.id;
  const url = "https://exemplo.org/ana";
  page = (await createEvidence(h.user, { kind: "webpage", title: "Perfil", url, sha256: HASH, investigationId: inv })).id;
  const located = { entityId: ana, prop: "location", value: "Recife", investigationId: inv, evidenceIds: [page] };
  city = (await addAttribute(h.user, located)).id;
  reportId = (await createReport(h.user, { investigationId: inv, title: "Relatório" })).id;
});

const suggest = (...turns: Turn[]) =>
  h.run({ task: "suggest_report", investigationId: inv, target: { reportId }, prompt: "Sugira" }, ...turns);

const read: [string, unknown] = ["report_read", {}];
const paragraph = (text: string, evidenceIds: string[]) => ({ type: "paragraph", sentences: [{ text, evidenceIds }] });
const judgment = {
  type: "keyJudgment",
  likelihood: "likely",
  confidence: "moderate",
  basis: [] as string[],
  sentences: [{ text: "x", evidenceIds: [] as string[] }],
};
const suggestion = (section: string, ...blocks: unknown[]): [string, unknown] => ["report_suggest", { section, blocks }];

async function outputs(runId: string) {
  return (await listToolCalls(h.db, runId)).map((c) => ({ status: c.status, text: c.output?.text ?? "" }));
}

/** The suggestions of a section, in order. */
async function suggestionsIn(key: string): Promise<SuggestionNode[]> {
  const report = await getReport(h.db, reportId);
  const section = report!.doc.content.content.find((s) => s.attrs.key === key)!;
  return section.content.filter((n): n is SuggestionNode => n.type === "suggestion");
}

describe("a report session", () => {
  it("needs the person to pick a draft report of the investigation", async () => {
    await expect(h.runner.start({ task: "suggest_report", investigationId: inv, prompt: "x" })).rejects.toThrow(
      "Escolha um relatório",
    );
    const other = (await createInvestigation(h.user, { title: "Outro" })).id;
    const foreign = (await createReport(h.user, { investigationId: other, title: "Outro" })).id;
    await expect(
      h.runner.start({ task: "suggest_report", investigationId: inv, target: { reportId: foreign }, prompt: "x" }),
    ).rejects.toThrow("rascunho desta investigação");
  });

  it("reads an outline of the draft, with what each section cites", async () => {
    const runId = await suggest(calls([read]), says("Pronto."));
    const [out] = await outputs(runId);
    const view = JSON.parse(out!.text) as { reportId: string; sections: { key: string; label: string; evidenceIds: string[] }[] };
    expect(view.reportId).toBe(reportId);
    expect(view.sections.map((s) => s.key)).toContain("summary");
    expect(view.sections.find((s) => s.key === "summary")).toMatchObject({ label: "Sumário executivo" });
    expect(view.sections.flatMap((s) => s.evidenceIds)).toContain(page);
    expect((await mustGetRun(h.db, runId)).tainted).toBe(false);
  });

  it("appends a suggestion stamped with the run and leaves the person's text alone", async () => {
    const before = acceptedSections((await getReport(h.db, reportId))!.doc);
    const runId = await suggest(
      calls([
        suggestion(
          "profile",
          paragraph("Ana mora em Recife.", [page]),
          { ...judgment, basis: [page], sentences: [{ text: "o perfil é da Ana", evidenceIds: [page] }] },
          { type: "entityCard", entityId: ana, fields: ["location"] },
          { type: "evidenceTable", evidenceIds: [page], columns: ["ref", "title"] },
          { type: "timeline", items: [{ table: "attribute", id: city }] },
          { type: "list", ordered: false, items: [{ sentences: [{ text: "Um ponto.", evidenceIds: [] }] }] },
        ),
      ]),
      says("Pronto."),
    );
    const [out] = await outputs(runId);
    expect(out).toMatchObject({ status: "ok" });
    expect(JSON.parse(out!.text)).toMatchObject({ reportId, section: "profile", blocks: 6, review_state: "pending" });

    const [added] = await suggestionsIn("profile");
    expect(added!.attrs).toMatchObject({ runId, tainted: false });
    expect(added!.content.map((b) => b.type)).toEqual([
      "paragraph",
      "keyJudgment",
      "entityCard",
      "evidenceTable",
      "timeline",
      "bulletList",
    ]);
    expect(added!.content[0]).toMatchObject({
      content: [
        { type: "text", text: "Ana mora em Recife." },
        { type: "citation", attrs: { evidenceId: page, evidenceSha256: HASH } },
      ],
    });
    expect(acceptedSections((await getReport(h.db, reportId))!.doc)).toEqual(before);
    const [audit] = await h.db.select<{ actor: string }>(
      "SELECT actor FROM audit_log WHERE tbl = 'report' AND action = 'update'",
    );
    expect(audit).toMatchObject({ actor: `agent:${runId}` });
  });

  it("refuses evidence, entities and statements outside the investigation", async () => {
    const other = (await createInvestigation(h.user, { title: "Outro" })).id;
    const far = (await createEvidence(h.user, { kind: "webpage", title: "Longe", investigationId: other })).id;
    const stranger = (await createEntity(h.user, { type: "person", label: "Bia", investigationId: other })).entity.id;
    const runId = await suggest(
      calls([suggestion("summary", paragraph("Algo.", [far]))]),
      calls([suggestion("summary", { type: "entityCard", entityId: stranger, fields: [] })]),
      calls([suggestion("summary", { ...judgment, basis: ["nada"] })]),
      calls([suggestion("summary", { type: "timeline", items: [{ table: "relation", id: "nada" }] })]),
      says("Pronto."),
    );
    const out = await outputs(runId);
    expect(out.map((o) => o.status)).toEqual(["error", "error", "error", "error"]);
    expect(out[0]!.text).toContain("não é desta investigação");
    expect(await suggestionsIn("summary")).toEqual([]);
  });

  it("refuses the cover, unknown blocks and an actor of its own", async () => {
    const runId = await suggest(
      calls([suggestion("cover", paragraph("Capa.", [page]))]),
      calls([suggestion("summary", { type: "graphImage", canvasId: "c" })]),
      calls([["report_suggest", { section: "summary", blocks: [paragraph("Oi.", [page])], actor: "user" }]]),
      calls([suggestion("summary", { type: "paragraph", sentences: [] })]),
      says("Pronto."),
    );
    expect((await outputs(runId)).map((o) => o.status)).toEqual(["error", "error", "error", "error"]);
    expect(await suggestionsIn("summary")).toEqual([]);
  });

  it("reads again and retries once when the person saved in between", async () => {
    const batch = h.db.batch.bind(h.db);
    let saves = 0;
    h.db.batch = async (statements: Statement[]) => {
      const first = statements[0];
      const byAgent = first?.sql.startsWith("UPDATE report") && JSON.stringify(first.params).includes("agent:");
      if (byAgent && saves < 1) {
        saves++;
        const stored = (await getReport(h.db, reportId))!;
        const doc = { ...stored.doc, meta: { ...stored.doc.meta, title: "Título novo" } };
        await saveDraft(h.user, reportId, doc, stored.updated_at);
      }
      return batch(statements);
    };
    const runId = await suggest(calls([suggestion("summary", paragraph("Resumo.", [page]))]), says("Pronto."));
    expect((await outputs(runId))[0]).toMatchObject({ status: "ok" });
    const report = (await getReport(h.db, reportId))!;
    expect(report.title).toBe("Título novo");
    expect(await suggestionsIn("summary")).toHaveLength(1);
  });

  it("gives up when the person keeps saving", async () => {
    const batch = h.db.batch.bind(h.db);
    h.db.batch = async (statements: Statement[]) => {
      const first = statements[0];
      if (first?.sql.startsWith("UPDATE report") && JSON.stringify(first.params).includes("agent:")) {
        const stored = (await getReport(h.db, reportId))!;
        const title = `${stored.doc.meta.title}!`;
        await saveDraft(h.user, reportId, { ...stored.doc, meta: { ...stored.doc.meta, title } }, stored.updated_at);
      }
      return batch(statements);
    };
    const runId = await suggest(calls([suggestion("summary", paragraph("Resumo.", [page]))]), says("Pronto."));
    const [out] = await outputs(runId);
    expect(out).toMatchObject({ status: "error" });
    expect(out!.text).toContain("mudou em outro lugar");
    expect(await suggestionsIn("summary")).toEqual([]);
  });

  it("marks the suggestion when the run read outside text", async () => {
    await suggest(calls([suggestion("summary", paragraph("Primeira.", [page]))]), says("Pronto."));
    const runId = await suggest(calls([read]), calls([suggestion("summary", paragraph("Segunda.", [page]))]), says("Pronto."));
    expect((await listToolCalls(h.db, runId))[0]).toMatchObject({ status: "ok", tainted: true });
    const [, second] = await suggestionsIn("summary");
    expect(second!.attrs).toMatchObject({ runId, tainted: true });
  });

  it("stops when the report is finalized or deleted", async () => {
    const finalize: Turn = async (req, onEvent) => {
      await h.db.execute("UPDATE report SET status = 'final' WHERE id = ?", [reportId]);
      return calls([read, suggestion("summary", paragraph("Resumo.", [page]))])(req, onEvent);
    };
    const runId = await suggest(finalize, says("Pronto."));
    const out = await outputs(runId);
    expect(out.map((o) => o.status)).toEqual(["error", "error"]);
    expect(out[0]!.text).toContain("finalizado");
  });

  it("is not offered to other tasks", async () => {
    const runId = await h.run({ investigationId: inv }, calls([suggestion("summary", paragraph("x", [page]))]), says("Pronto."));
    expect((await outputs(runId))[0]).toMatchObject({ status: "denied" });
  });
});
