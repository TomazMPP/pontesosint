import { beforeAll, describe, expect, it } from "vitest";
import { WMN_OVERRIDES } from "@/domain/report/attribution";
import { listRuns as listAgentRuns, mustGetRun } from "@/repo/agent";
import { pendingApprovals } from "@/repo/approvals";
import { listCanvases, listNodes } from "@/repo/canvas";
import { listEvidence } from "@/repo/evidence";
import { listInvestigations } from "@/repo/investigations";
import { listReports, reportsCiting } from "@/repo/reports";
import { listPending } from "@/repo/review";
import { listRuns, wmnOverrides } from "@/repo/tools";
import { seedDemo } from "./demo-seed";
import { MemoryDriver } from "./testing";

describe("the demo data", () => {
  const db = new MemoryDriver();
  beforeAll(() => seedDemo(db));

  const mainCase = async () => {
    const found = (await listInvestigations(db)).find((i) => i.title.startsWith("Caso exemplo"));
    if (!found) throw new Error("no demo case");
    return found;
  };

  it("has a WhatsMyName run that records the overrides this build ships", async () => {
    const runs = (await listRuns(db)).filter((r) => r.tool === "wmn");
    expect(runs).toHaveLength(1);
    expect(await wmnOverrides(db, runs.map((r) => r.id))).toEqual([WMN_OVERRIDES.sha256]);
  });

  it("has evidence of several kinds, each with its hash", async () => {
    const evidence = await listEvidence(db, { investigationId: (await mainCase()).id });
    expect(evidence).toHaveLength(8);
    expect(new Set(evidence.map((e) => e.kind))).toEqual(
      new Set(["webpage", "tool_output", "screenshot", "document", "api_response"]),
    );
    expect(evidence.every((e) => /^[0-9a-f]{64}$/.test(e.sha256 ?? ""))).toBe(true);
  });

  it("lays the case out on its main canvas", async () => {
    const [canvas] = await listCanvases(db, (await mainCase()).id);
    const nodes = await listNodes(db, canvas!.id);
    expect(nodes.filter((n) => n.kind === "entity")).toHaveLength(8);
    expect(nodes.filter((n) => n.kind === "evidence")).toHaveLength(3);
    expect(nodes.filter((n) => n.kind === "group")).toHaveLength(1);
  });

  it("has a report draft that cites evidence", async () => {
    const reports = await listReports(db);
    expect(reports.map((r) => r.status)).toEqual(["draft"]);
    const [doc] = (await listEvidence(db)).filter((e) => e.kind === "document");
    expect((await reportsCiting(db, doc!.id)).length).toBeGreaterThan(0);
  });

  it("names the run behind every pending group", async () => {
    const groups = await listPending(db);
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.filter((g) => g.title === null)).toEqual([]);
  });

  it("has an agent session with a finished run and one waiting for a person", async () => {
    const approvals = await pendingApprovals(db);
    expect(approvals.map((a) => a.kind)).toEqual(["promote_fact"]);
    const run = await mustGetRun(db, approvals[0]!.run_id);
    const runs = await listAgentRuns(db, run.session_id);
    expect(runs.map((r) => r.status)).toEqual(["completed", "waiting_approval"]);
  });
});
