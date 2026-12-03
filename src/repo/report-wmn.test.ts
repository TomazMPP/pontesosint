import { beforeEach, describe, expect, it } from "vitest";
import { WMN_ATTRIBUTION, WMN_OVERRIDES, wmnAttribution } from "@/domain/report/attribution";
import type { CitationNode } from "@/domain/report/doc";
import { insertStmt, newId, type Ctx } from "./core";
import { createEvidence } from "./evidence";
import { resolveReport } from "./report-resolve";
import { cites, docWith, HASH, para, reportFixture, words, type Fixture } from "./report-testing";
import { wmnEvidenceRuns } from "./report-wmn";
import { addAttribute } from "./statements";

let f: Fixture;

beforeEach(async () => {
  f = await reportFixture();
});

/** A WhatsMyName run whose input records `overridesSha`, or nothing. */
async function run(id: string, overridesSha?: string): Promise<Ctx> {
  const input = { username: "ana", categories: null, nsfw: false, ...(overridesSha && { overridesSha }) };
  await f.db.batch([
    insertStmt("tool_run", {
      id,
      investigation_id: f.investigation.id,
      tool: "wmn",
      input: JSON.stringify(input),
      created_at: "2026-11-30T09:00:00.000Z",
    }),
  ]);
  return { db: f.db, actor: `tool:${id}` };
}

/** Evidence the run collected itself. */
function collected(tool: Ctx, title = "Resposta do site") {
  return createEvidence(tool, {
    kind: "tool_output",
    title,
    tool: "wmn",
    sha256: HASH,
    investigationId: f.investigation.id,
  });
}

/** Evidence of a person that a result of `runId` points to. */
async function pointedTo(runId: string) {
  const ev = await createEvidence(f.user, {
    kind: "webpage",
    title: "Perfil",
    sha256: HASH,
    investigationId: f.investigation.id,
  });
  await f.db.batch([
    insertStmt("tool_result", {
      id: newId(),
      run_id: runId,
      site: "Exemplo",
      outcome: "found",
      evidence_id: ev.id,
      created_at: "2026-11-30T09:01:00.000Z",
    }),
  ]);
  return ev;
}

async function attributions(...citations: CitationNode[]) {
  const doc = docWith(f.investigation.id, { summary: [para(words("x"), ...citations)] });
  const ir = await resolveReport(f.db, doc, { reportId: "r1", version: 1, date: "2026-12-02T10:00:00.000Z" });
  return ir.attributions;
}

const OTHER = "b".repeat(64);

describe("the WhatsMyName runs behind evidence", () => {
  it("are the run that collected it, the one it derives from and the one whose result points to it", async () => {
    const own = await collected(await run("runA"));
    const copy = await createEvidence(f.user, {
      kind: "text",
      title: "Cópia",
      sha256: HASH,
      derivedFrom: own.id,
      investigationId: f.investigation.id,
    });
    await run("runB");
    const page = await pointedTo("runB");
    await run("unused");
    expect([...(await wmnEvidenceRuns(f.db, [copy.id, page.id, f.page.id]))].sort()).toEqual(["runA", "runB"]);
    expect(await wmnEvidenceRuns(f.db, [f.page.id])).toEqual(new Set());
    expect(await wmnEvidenceRuns(f.db, [])).toEqual(new Set());
  });

  it("leave out runs of other tools", async () => {
    await f.db.batch([
      insertStmt("tool_run", { id: "other", tool: "other", input: "{}", created_at: "2026-11-30T09:00:00.000Z" }),
    ]);
    const ev = await createEvidence({ db: f.db, actor: "tool:other" }, { kind: "text", title: "x", sha256: HASH });
    expect(await wmnEvidenceRuns(f.db, [ev.id])).toEqual(new Set());
  });
});

describe("the attribution of a report", () => {
  it("summarizes the list this build ships when the cited run recorded it", async () => {
    const own = await collected(await run("runA", WMN_OVERRIDES.sha256));
    // A run the report does not reach says nothing about it.
    await collected(await run("unused", OTHER));
    const [attribution] = await attributions(cites(own.id));
    expect(attribution).toEqual(wmnAttribution([WMN_OVERRIDES.sha256]));
    expect(attribution.lines).toContain(`SHA-256 da lista: ${WMN_OVERRIDES.sha256}`);
  });

  it("names the list of a run whose result points to the cited evidence", async () => {
    await run("runB", OTHER);
    const page = await pointedTo("runB");
    expect(await attributions(cites(page.id))).toEqual([wmnAttribution([OTHER])]);
  });

  it("names the list of a run that wrote a row the report shows", async () => {
    const tool = await run("runC", OTHER);
    const claim = await addAttribute(tool, {
      entityId: f.ana.id,
      prop: "account_status",
      value: "active",
      investigationId: f.investigation.id,
    });
    expect(await attributions(cites(f.page.id, { table: "attribute", id: claim.id }))).toEqual([
      wmnAttribution([OTHER]),
    ]);
  });

  it("says when some runs it reaches recorded no list", async () => {
    const known = await collected(await run("runA", WMN_OVERRIDES.sha256));
    const silent = await collected(await run("runB"));
    const [attribution] = await attributions(cites(known.id), cites(silent.id));
    expect(attribution).toEqual(wmnAttribution([WMN_OVERRIDES.sha256, null]));
    expect(attribution.lines).toContain(`SHA-256 da lista registrada: ${WMN_OVERRIDES.sha256}. Algumas buscas não registraram a lista.`);
  });

  it("keeps the general text when no run it reaches recorded a list", async () => {
    const silent = await collected(await run("runB"));
    expect(await attributions(cites(silent.id))).toEqual([WMN_ATTRIBUTION]);
  });

  it("has none without WhatsMyName", async () => {
    await collected(await run("runA", WMN_OVERRIDES.sha256));
    expect(await attributions(cites(f.page.id))).toEqual([]);
  });
});
