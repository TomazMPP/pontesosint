import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { WmnObservation, WmnSummary } from "@/lib/ipc";
import { closeRun, createRun, createSession, DEFAULT_BUDGET, failInterruptedRuns } from "./agent";
import { PermissionError, type Ctx } from "./core";
import { createEntity, deleteEntity, getEntity } from "./entities";
import { createInvestigation } from "./investigations";
import { reviewAttribute } from "./statements";
import {
  agentScanning,
  failAgentOrphanRuns,
  failOrphanRuns,
  failRun,
  getRun,
  listResults,
  listRuns,
  recordWmnRun,
  startWmnRun,
  triageResults,
  wmnOverrides,
  type NewWmnRun,
  type ToolResultView,
} from "./tools";

const INFO = { version: "0.1.0", datasetSha: "d".repeat(64) };
const SUMMARY: WmnSummary = {
  manifestSha256: "a".repeat(64),
  manifestSize: 900,
  stats: { found: 2, not_found: 1 },
  startedAt: "2026-12-02T10:00:00.000Z",
  finishedAt: "2026-12-02T10:01:00.000Z",
  stopped: null,
};

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

const start = (over: Partial<Omit<NewWmnRun, "info">> & { info?: NewWmnRun["info"] } = {}) =>
  startWmnRun(user, { username: "ana", info: INFO, ...over });

function seen(site: string, over: Partial<WmnObservation> = {}): WmnObservation {
  const url = `https://${site.toLowerCase().replace(/\W+/g, "")}.example/ana`;
  return {
    site,
    category: "social",
    url,
    requestUrl: url,
    method: "GET",
    outcome: "found",
    httpStatus: 200,
    detail: null,
    location: null,
    bodySha256: "b".repeat(64),
    bodySize: 100,
    bodyMime: "text/html",
    bodyStored: true,
    isApi: false,
    collectedAt: "2026-12-02T10:00:30.000Z",
    elapsedMs: 80,
    platformId: null,
    idScheme: null,
    ...over,
  };
}

const notFound = (site: string) => seen(site, { outcome: "not_found", httpStatus: 404, bodyStored: false });

/** Runs, records and returns the results by site. */
async function scan(observations: WmnObservation[], over: Parameters<typeof start>[0] = {}) {
  const run = await start(over);
  await recordWmnRun(db, run.id, observations, SUMMARY);
  const results = await listResults(db, run.id);
  return { run, at: (site: string) => results.find((r) => r.site === site) as ToolResultView };
}

const claims = (entityId: string | null) =>
  db.select<{ id: string; status: string; review_state: string; confidence: number | null; citations: number }>(
    `SELECT a.id, a.status, a.review_state, a.confidence,
            (SELECT count(*) FROM citation c WHERE c.target_type = 'attribute' AND c.target_id = a.id) AS citations
     FROM attribute a WHERE a.entity_id = ? AND a.prop = 'account_status'`,
    [entityId],
  );

describe("a run", () => {
  it("stores the input in the shape Rust reads", async () => {
    const run = await start({ username: "  ana.s " });
    expect(run).toMatchObject({ status: "running", initiated_by: "user", tool: "wmn", dataset_sha: INFO.datasetSha });
    const [row] = await db.select<{ input: string }>("SELECT input FROM tool_run");
    expect(JSON.parse(row.input)).toEqual({ username: "ana.s", categories: null, nsfw: false });
  });

  it("records at the start the overrides wmnInfo gave, for Rust to check", async () => {
    const sha = "0".repeat(64);
    const run = await start({ info: { ...INFO, overridesSha: sha } });
    expect(run.input.overridesSha).toBe(sha);
    const [row] = await db.select<{ input: string }>("SELECT input FROM tool_run WHERE id = ?", [run.id]);
    expect(JSON.parse(row.input)).toEqual({ username: "ana", categories: null, nsfw: false, overridesSha: sha });
    // The close keeps the one Rust checked.
    await recordWmnRun(db, run.id, [], SUMMARY, "1".repeat(64));
    expect((await getRun(db, run.id))?.input.overridesSha).toBe(sha);
    const odd = await start({ info: { ...INFO, overridesSha: "not a sha" } });
    expect(odd.input).not.toHaveProperty("overridesSha");
  });

  it("records at the close the overrides of a run opened without them", async () => {
    const sha = "0".repeat(64);
    const done = await start();
    await recordWmnRun(db, done.id, [], SUMMARY, sha);
    expect((await getRun(db, done.id))?.input).toEqual({ username: "ana", categories: null, nsfw: false, overridesSha: sha });
    const failed = await start();
    await failRun(user, failed.id, "sem rede", sha);
    expect((await getRun(db, failed.id))?.input.overridesSha).toBe(sha);
    const silent = await start();
    await recordWmnRun(db, silent.id, [], SUMMARY);
    const odd = await start();
    await recordWmnRun(db, odd.id, [], SUMMARY, "not a sha");
    expect((await getRun(db, odd.id))?.input).not.toHaveProperty("overridesSha");
    expect((await wmnOverrides(db, [done.id, failed.id, silent.id, odd.id])).sort()).toEqual([sha, sha, null, null]);
    expect(await wmnOverrides(db, [])).toEqual([]);
  });

  it.each(["", "a b", "a/b", "../etc", "@", "x".repeat(65), '"'])("refuses the name %j", async (username) => {
    await expect(start({ username })).rejects.toThrow("Use até 64");
    expect(await listRuns(db)).toEqual([]);
  });

  it("is closed when the window that started it is gone", async () => {
    const lost = await start();
    const current = await start();
    await failOrphanRuns(user, current.id);
    expect(await getRun(db, lost.id)).toMatchObject({ status: "failed" });
    expect(await getRun(db, current.id)).toMatchObject({ status: "running" });
    await expect(recordWmnRun(db, lost.id, [], SUMMARY)).rejects.toThrow("já terminou");
  });

  it("of an agent run in progress is not an orphan", async () => {
    const session = await createSession(user, { investigationId: null, title: "Teste", provider: "anthropic", model: "m" });
    const agentRun = await createRun(user, { sessionId: session.id, task: "username_search", budget: DEFAULT_BUDGET });
    const agent: Ctx = { db, actor: `agent:${agentRun.id}` };
    const driven = await startWmnRun(agent, { username: "ana", info: INFO });
    const lost = await start();
    expect(await agentScanning(db)).toBe(true);

    await failOrphanRuns(user);
    expect(await getRun(db, driven.id)).toMatchObject({ status: "running" });
    expect(await getRun(db, lost.id)).toMatchObject({ status: "failed" });
    // Only scans of agent runs that no longer run are the agent's orphans.
    expect(await failAgentOrphanRuns(user)).toBe(0);

    await failInterruptedRuns(user);
    expect(await agentScanning(db)).toBe(false);
    expect(await failAgentOrphanRuns(user)).toBe(1);
    expect(await getRun(db, driven.id)).toMatchObject({ status: "failed" });
  });

  it("of an agent run that waits or ended is closed with the other orphans", async () => {
    const session = await createSession(user, { investigationId: null, title: "Teste", provider: "anthropic", model: "m" });
    const agentRun = await createRun(user, { sessionId: session.id, task: "username_search", budget: DEFAULT_BUDGET });
    const agent: Ctx = { db, actor: `agent:${agentRun.id}` };
    const driven = await startWmnRun(agent, { username: "ana", info: INFO });
    await closeRun(agent, agentRun.id, "completed");
    await failOrphanRuns(user);
    expect(await getRun(db, driven.id)).toMatchObject({ status: "failed" });
  });

  it("says when it stopped before asking every site", async () => {
    const cancelled = await start();
    await recordWmnRun(db, cancelled.id, [], { ...SUMMARY, stopped: "cancelled" });
    expect(await getRun(db, cancelled.id)).toMatchObject({ status: "cancelled", error: null });
    const late = await start();
    await recordWmnRun(db, late.id, [], { ...SUMMARY, stopped: "run_timeout" });
    expect(await getRun(db, late.id)).toMatchObject({ status: "cancelled", error: "Tempo máximo da execução atingido." });
  });
});

describe("recording", () => {
  it("turns the manifest and the kept bodies into evidence", async () => {
    const { run, at } = await scan([
      seen("GitHub (User)"),
      seen("Reddit", { isApi: true, bodyMime: "application/json" }),
      seen("Steam", { outcome: "partial", detail: "partial_found" }),
      notFound("Twitch"),
    ]);
    const evidence = await db.select<Record<string, unknown>>("SELECT * FROM evidence ORDER BY id");
    const [manifest, ...bodies] = evidence;
    expect(manifest).toMatchObject({
      kind: "tool_output",
      title: 'Busca pelo nome de usuário "ana" em 4 sites',
      sha256: SUMMARY.manifestSha256,
      collector: `tool:${run.id}`,
      tool: "wmn",
    });
    expect(bodies.map((b) => b.kind)).toEqual(["webpage", "api_response", "webpage"]);
    for (const b of bodies) {
      expect(b).toMatchObject({ derived_from: manifest.id, collected_at: "2026-12-02T10:00:30.000Z" });
    }
    expect(at("Twitch")).toMatchObject({ outcome: "not_found", evidence_id: null, entity_id: null });
    expect(await getRun(db, run.id)).toMatchObject({
      status: "completed",
      stats: SUMMARY.stats,
      finished_at: SUMMARY.finishedAt,
    });
  });

  it("names one site in the singular in the title of the manifest", async () => {
    await scan([seen("GitHub (User)")]);
    const [manifest] = await db.select<{ title: string }>("SELECT title FROM evidence WHERE kind = 'tool_output'");
    expect(manifest?.title).toBe('Busca pelo nome de usuário "ana" em 1 site');
  });

  it("proposes a pending account with a claim, and never who owns it", async () => {
    await createEntity(user, { type: "person", label: "Ana" });
    const { at } = await scan([seen("GitHub (User)")]);
    const { entity_id } = at("GitHub (User)");
    expect(await getEntity(db, entity_id as string)).toMatchObject({
      type: "account",
      origin: "tool",
      review_state: "pending",
      data: { platform: "github", handle: "ana" },
    });
    expect(await claims(entity_id)).toMatchObject([
      { status: "claim", review_state: "pending", confidence: null, citations: 1 },
    ]);
    expect(await db.select("SELECT id FROM relation")).toEqual([]);
    expect(await db.select("SELECT id FROM match_judgement")).toEqual([]);
  });

  it("makes no account from a doubtful answer or a search page", async () => {
    const { at } = await scan([seen("Steam", { outcome: "conflicting" }), seen("HudsonRock")]);
    expect(at("Steam")).toMatchObject({ entity_id: null, triage: "new" });
    expect(at("HudsonRock")).toMatchObject({ entity_id: null });
    expect(await db.select("SELECT id FROM entity")).toEqual([]);
  });

  it("cites the claim already there when it finds the account again", async () => {
    const first = await scan([seen("GitHub (User)"), seen("GitHub (Gists)")]);
    const { entity_id } = first.at("GitHub (User)");
    expect(first.at("GitHub (Gists)").entity_id).toBe(entity_id);
    await scan([seen("GitHub (User)")]);
    expect(await claims(entity_id)).toMatchObject([{ citations: 3 }]);
  });

  it("does not bring back an account somebody deleted", async () => {
    const first = await scan([seen("Reddit")]);
    const id = first.at("Reddit").entity_id as string;
    await deleteEntity(user, id);
    const again = await scan([seen("Reddit")]);
    expect((await getEntity(db, id))?.deleted_at).not.toBeNull();
    expect(await claims(id)).toMatchObject([{ citations: 1 }]);

    await triageResults(user, [again.at("Reddit").id], "accepted");
    expect(await getEntity(db, id)).toMatchObject({ deleted_at: null, review_state: "accepted" });
  });

  it("cites the manifest when the body could not be stored", async () => {
    const { at } = await scan([seen("Reddit", { bodyStored: false })]);
    const [manifest] = await db.select<{ id: string }>("SELECT id FROM evidence");
    expect(at("Reddit").evidence_id).toBe(manifest.id);
    expect(await claims(at("Reddit").entity_id)).toMatchObject([{ citations: 1 }]);
  });
});

describe("ids", () => {
  const idClaims = (entityId: string | null) =>
    db.select<{ value: string; scheme: string; review_state: string; citations: number }>(
      `SELECT a.value, json_extract(a.qualifiers, '$.scheme') AS scheme, a.review_state,
              (SELECT count(*) FROM citation c WHERE c.target_type = 'attribute' AND c.target_id = a.id) AS citations
       FROM attribute a WHERE a.entity_id = ? AND a.prop = 'platform_id' ORDER BY a.created_at`,
      [entityId],
    );
  const github = (over: Partial<WmnObservation> = {}) =>
    seen("GitHub (User)", { isApi: true, platformId: "583231", idScheme: "id", ...over });

  it("keys a new account by the id the site gave, and claims it", async () => {
    const { at } = await scan([github()]);
    const id = at("GitHub (User)").entity_id as string;
    expect(await getEntity(db, id)).toMatchObject({
      review_state: "pending",
      dedupe_key: "account:github#583231",
      data: { platform: "github", handle: "ana", platform_id: "583231" },
    });
    expect((await getEntity(db, id))?.data).not.toHaveProperty("id_scheme");
    expect(await idClaims(id)).toEqual([{ value: "583231", scheme: "id", review_state: "pending", citations: 1 }]);
  });

  it("keys the account by the id whichever answer came first", async () => {
    const { at } = await scan([seen("GitHub (Gists)"), github()]);
    const id = at("GitHub (User)").entity_id as string;
    expect(at("GitHub (Gists)").entity_id).toBe(id);
    expect((await getEntity(db, id))?.data.platform_id).toBe("583231");
  });

  it("finds an account renamed since by its id, without editing it", async () => {
    const first = await scan([github()]);
    const id = first.at("GitHub (User)").entity_id as string;
    const again = await scan([github()], { username: "bia" });
    expect(again.at("GitHub (User)").entity_id).toBe(id);
    expect((await getEntity(db, id))?.data).toMatchObject({ handle: "ana", platform_id: "583231" });
    expect(await idClaims(id)).toMatchObject([{ value: "583231", citations: 2 }]);
  });

  it("only claims the id of an account a person registered", async () => {
    const { entity } = await createEntity(user, { type: "account", data: { platform: "github", handle: "ana" } });
    const { at } = await scan([github()]);
    expect(at("GitHub (User)").entity_id).toBe(entity.id);
    const kept = await getEntity(db, entity.id);
    expect(kept?.data).toEqual({ platform: "github", handle: "ana" });
    expect(kept?.dedupe_key).toBe("account:github:ana");
    expect(await idClaims(entity.id)).toMatchObject([{ value: "583231", review_state: "pending" }]);
  });

  it("keeps the answers about one name on the account the id named", async () => {
    // An older record holds the handle under another id: the name changed hands.
    const { entity: old } = await createEntity(user, {
      type: "account",
      data: { platform: "github", handle: "ana", platform_id: "999" },
    });
    const { at } = await scan([seen("GitHub (Gists)"), github()]);
    const id = at("GitHub (User)").entity_id as string;
    expect(id).not.toBe(old.id);
    expect(at("GitHub (Gists)").entity_id).toBe(id);
    expect(await claims(id)).toMatchObject([{ review_state: "pending", citations: 2 }]);
    expect(await claims(old.id)).toEqual([]);
  });

  it("scopes a Mastodon id to its server", async () => {
    const site = "Fosstodon.org (Mastodon Instance)";
    const o = seen(site, { url: "https://fosstodon.org/@ana", platformId: "1093", idScheme: "local@fosstodon.org" });
    const { at } = await scan([o]);
    const id = at(site).entity_id as string;
    expect((await getEntity(db, id))?.data).toEqual({
      platform: "mastodon",
      handle: "ana@fosstodon.org",
      url: "https://fosstodon.org/@ana",
      platform_id: "1093",
      id_scheme: "local@fosstodon.org",
    });
    expect(await idClaims(id)).toMatchObject([{ value: "1093", scheme: "local@fosstodon.org" }]);
  });

  it("drops an id it cannot compare or that a doubtful answer gave", async () => {
    const mastodon = "Fosstodon.org (Mastodon Instance)";
    const { at } = await scan([
      github({ idScheme: "a/b" }),
      seen(mastodon, { url: "https://fosstodon.org/@ana", platformId: "1093", idScheme: "local" }),
      seen("Reddit", { outcome: "partial", platformId: "t2_abc", idScheme: "id" }),
    ]);
    for (const site of ["GitHub (User)", mastodon]) {
      const id = at(site).entity_id as string;
      expect((await getEntity(db, id))?.data).not.toHaveProperty("platform_id");
      expect(await idClaims(id)).toEqual([]);
    }
    expect(at("Reddit").entity_id).toBeNull();
  });

  it("follows the triage of the result", async () => {
    const { at } = await scan([github(), seen("Codeberg", { platformId: "7", idScheme: "id" })]);
    await triageResults(user, [at("GitHub (User)").id], "accepted");
    expect(await idClaims(at("GitHub (User)").entity_id)).toMatchObject([{ review_state: "accepted" }]);
    await triageResults(user, [at("Codeberg").id], "dismissed");
    expect(await idClaims(at("Codeberg").entity_id)).toMatchObject([{ review_state: "rejected" }]);
  });

  it("leaves the id to the answer that read it", async () => {
    const { at } = await scan([github(), seen("GitHub (Gists)")]);
    const id = at("GitHub (User)").entity_id as string;
    expect(at("GitHub (Gists)").entity_id).toBe(id);

    // Another answer still backs the account, but not the id.
    await triageResults(user, [at("GitHub (User)").id], "dismissed");
    expect(await idClaims(id)).toMatchObject([{ review_state: "rejected" }]);
    expect(await claims(id)).toMatchObject([{ review_state: "pending" }]);

    await triageResults(user, [at("GitHub (Gists)").id], "accepted");
    expect(await idClaims(id)).toMatchObject([{ review_state: "rejected" }]);
    expect(await claims(id)).toMatchObject([{ review_state: "accepted" }]);
  });

  it("does not accept an id somebody rejected", async () => {
    const { at } = await scan([github()]);
    const id = at("GitHub (User)").entity_id as string;
    const [{ id: claimId }] = await db.select<{ id: string }>(
      "SELECT id FROM attribute WHERE entity_id = ? AND prop = 'platform_id'",
      [id],
    );
    await reviewAttribute(user, claimId, "rejected");
    await triageResults(user, [at("GitHub (User)").id], "accepted");
    expect(await idClaims(id)).toMatchObject([{ review_state: "rejected" }]);
    expect(await claims(id)).toMatchObject([{ review_state: "accepted" }]);
  });

  it("keeps the id rejected when a dismissed result is accepted", async () => {
    const { at } = await scan([github()]);
    const id = at("GitHub (User)").entity_id as string;
    await triageResults(user, [at("GitHub (User)").id], "dismissed");
    await triageResults(user, [at("GitHub (User)").id], "accepted");
    expect(await claims(id)).toMatchObject([{ review_state: "accepted" }]);
    expect(await idClaims(id)).toMatchObject([{ review_state: "rejected" }]);
  });
});

describe("triage", () => {
  it("is for people only", async () => {
    const { run, at } = await scan([seen("Reddit")]);
    const machine: Ctx = { db, actor: `tool:${run.id}` };
    await expect(triageResults(machine, [at("Reddit").id], "accepted")).rejects.toBeInstanceOf(PermissionError);
  });

  it("accepts the account and its claim, still a claim, into the investigation", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const { at } = await scan([seen("Reddit"), seen("Steam")], { investigationId: inv.id });
    const members = () => db.select("SELECT entity_id FROM investigation_entity");
    expect(await members()).toEqual([]);

    const { id, entity_id, evidence_id } = at("Reddit");
    await triageResults(user, [id], "accepted");
    expect(await claims(entity_id)).toMatchObject([{ status: "claim", review_state: "accepted", citations: 1 }]);
    expect(await members()).toEqual([{ entity_id }]);
    const linked = await db.select("SELECT 1 FROM investigation_evidence WHERE evidence_id = ?", [evidence_id]);
    expect(linked).toHaveLength(1);
    expect(await claims(at("Steam").entity_id)).toMatchObject([{ review_state: "pending" }]);
  });

  it("makes the account of a doubtful answer only when a person accepts it", async () => {
    const { run, at } = await scan([seen("Steam", { outcome: "conflicting" })]);
    await triageResults(user, [at("Steam").id], "accepted");
    const [result] = await listResults(db, run.id);
    expect(result).toMatchObject({ triage: "accepted", entity_review_state: "accepted" });
    expect(await claims(result.entity_id)).toMatchObject([{ status: "claim", review_state: "accepted", citations: 1 }]);
  });

  it("refuses a result without evidence", async () => {
    const { at } = await scan([notFound("Twitch")]);
    await expect(triageResults(user, [at("Twitch").id], "accepted")).rejects.toThrow("não tem evidência");
  });

  it("dismisses the proposal once nothing else in the run backs it", async () => {
    const { at } = await scan([seen("GitHub (User)"), seen("GitHub (Gists)")]);
    const id = at("GitHub (User)").entity_id as string;
    await triageResults(user, [at("GitHub (Gists)").id], "dismissed");
    expect((await getEntity(db, id))?.review_state).toBe("pending");
    await triageResults(user, [at("GitHub (User)").id], "dismissed");
    expect((await getEntity(db, id))?.review_state).toBe("rejected");
    expect(await claims(id)).toMatchObject([{ review_state: "rejected" }]);

    await triageResults(user, [at("GitHub (User)").id], "accepted");
    expect((await getEntity(db, id))?.review_state).toBe("accepted");
    await expect(triageResults(user, [at("GitHub (User)").id], "dismissed")).rejects.toThrow("já foi aceito");
  });

  it("does not reject an account a person registered", async () => {
    const { entity } = await createEntity(user, { type: "account", data: { platform: "reddit", handle: "ana" } });
    const { at } = await scan([seen("Reddit")]);
    expect(at("Reddit").entity_id).toBe(entity.id);
    await triageResults(user, [at("Reddit").id], "dismissed");
    expect((await getEntity(db, entity.id))?.review_state).toBe("accepted");
    expect(await claims(entity.id)).toMatchObject([{ review_state: "rejected" }]);
  });

  it("records who decided", async () => {
    const { at } = await scan([seen("Reddit")]);
    await triageResults(user, [at("Reddit").id], "dismissed");
    const [entry] = await db.select("SELECT actor, action FROM audit_log WHERE tbl = 'tool_result'");
    expect(entry).toEqual({ actor: "user", action: "review" });
  });
});
