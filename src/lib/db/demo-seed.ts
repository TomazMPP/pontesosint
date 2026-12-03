/**
 * Fictitious demo data for the dev browser preview. Every name, handle and
 * address below is invented; domains use the reserved example.* names.
 * Writes go through the real repositories, so audit, review states and the
 * agent guards behave exactly as in the app.
 */
import { DEFAULT_MODEL } from "@/agent/run-state";
import { createRegistry, TOOLS } from "@/agent/registry";
import { AgentRunner } from "@/agent/runner";
import type { Block, ChatResult, Provider, StopReason } from "@/agent/types";
import type { LayoutRunner } from "@/domain/canvas-layout";
import type { Entity } from "@/domain/model";
import { WMN_OVERRIDES } from "@/domain/report/attribution";
import { WMN_DATASET } from "@/domain/wmn-dataset";
import type { Outcome, WmnObservation } from "@/lib/ipc";
import { nowIso } from "@/lib/utils";
import type { SqlDriver } from "./driver";
import { closeRun, createRun, createSession, DEFAULT_BUDGET } from "@/repo/agent";
import type { Ctx } from "@/repo/core";
import { listCanvases } from "@/repo/canvas";
import { runBatch } from "@/repo/canvas-commands";
import { createInvestigation } from "@/repo/investigations";
import { createEntity } from "@/repo/entities";
import { addAttribute, addRelation } from "@/repo/statements";
import { cite, createEvidence } from "@/repo/evidence";
import { createNote, listNotes } from "@/repo/notes";
import { createReport } from "@/repo/reports";
import { addTag } from "@/repo/tags";
import { recordWmnRun, startWmnRun } from "@/repo/tools";

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** "Fórum Exemplo" -> "forum-exemplo": the site name without accents, as a host label. */
function slug(site: string): string {
  return site.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\W+/g, "-");
}

/** A username search as the app would have recorded it. The sites do not exist. */
async function seedToolRun(user: Ctx, investigationId: string): Promise<void> {
  const username = "ana_exemplo";
  const now = nowIso();
  const answer = (site: string, category: string, outcome: Outcome, httpStatus: number | null, detail: string | null = null): WmnObservation => ({
    site,
    category,
    url: `https://${slug(site)}.example.com/${username}`,
    requestUrl: null,
    method: null,
    outcome,
    httpStatus,
    detail,
    location: null,
    bodySha256: null,
    bodySize: null,
    bodyMime: null,
    bodyStored: false,
    isApi: false,
    collectedAt: now,
    elapsedMs: null,
    platformId: null,
    idScheme: null,
  });
  const observations = [
    answer("Fotos Exemplo", "images", "found", 200),
    answer("Fórum Exemplo", "social", "found", 200),
    answer("Blog Exemplo", "blog", "partial", 200, "partial_found"),
    answer("Jogos Exemplo", "gaming", "conflicting", 200),
    answer("Código Exemplo", "coding", "not_found", 404),
    answer("Música Exemplo", "music", "not_found", 404),
    answer("Vídeo Exemplo", "video", "blocked", 403),
    answer("Social Exemplo", "social", "rate_limited", 429),
    answer("Arte Exemplo", "art", "error", null, "timeout"),
    answer("Loja Exemplo", "shopping", "skipped", null, "captcha"),
  ];
  const stats: Partial<Record<Outcome, number>> = {};
  for (const { outcome } of observations) stats[outcome] = (stats[outcome] ?? 0) + 1;

  const run = await startWmnRun(user, {
    username,
    investigationId,
    info: { version: "0.1.0", datasetSha: WMN_DATASET.sha256, overridesSha: WMN_OVERRIDES.sha256 },
  });
  const manifest = JSON.stringify(observations);
  await recordWmnRun(user.db, run.id, observations, {
    manifestSha256: await sha256(manifest),
    manifestSize: manifest.length,
    stats,
    startedAt: now,
    finishedAt: now,
    stopped: null,
  });
}

// ------------------------------------------------------------------ canvas

/** The demo places every node itself; nothing asks for an automatic layout. */
const noLayout: LayoutRunner = async () => {
  throw new Error("Os dados de exemplo não usam layout automático.");
};

interface CanvasPeople {
  ana: Entity;
  bruno: Entity;
  gh: Entity;
  masto: Entity;
  email: Entity;
  domain: Entity;
  org: Entity;
  city: Entity;
  evidence: { page: string; doc: string; api: string };
}

/** Lays the case out on its main canvas, as a person would arrange it. */
async function seedCanvas(user: Ctx, investigationId: string, p: CanvasPeople): Promise<void> {
  const canvas = (await listCanvases(user.db, investigationId))[0];
  if (!canvas) throw new Error("A investigação de exemplo não tem canvas.");
  const entity = (e: Entity, x: number, y: number) => ({ ref: { kind: "entity" as const, id: e.id }, at: { x, y } });
  const evidence = (id: string, x: number, y: number) => ({ ref: { kind: "evidence" as const, id }, at: { x, y } });

  const placed = await runBatch(
    user.db,
    {
      canvasId: canvas.id,
      baseVersion: canvas.version,
      actor: user.actor,
      label: "Montar o caso",
      commands: [
        {
          op: "add_nodes",
          nodes: [
            entity(p.ana, 640, 270),
            entity(p.email, 120, 150),
            entity(p.masto, 120, 270),
            entity(p.gh, 120, 390),
            entity(p.domain, 1000, 130),
            entity(p.bruno, 1000, 270),
            entity(p.org, 1000, 410),
            entity(p.city, 640, 450),
            evidence(p.evidence.api, 110, 560),
            evidence(p.evidence.page, 400, 560),
            evidence(p.evidence.doc, 800, 560),
          ],
        },
      ],
    },
    noLayout,
  );
  if (!placed.result.ok) throw new Error(placed.result.message);
  const [, email, masto, gh] = placed.result.nodeIds;
  const grouped = await runBatch(
    user.db,
    {
      canvasId: canvas.id,
      baseVersion: placed.result.version,
      actor: user.actor,
      label: "Agrupar contas",
      commands: [{ op: "group", nodeIds: [email!, masto!, gh!], label: "Contas e contato", color: "cat-account" }],
    },
    noLayout,
  );
  if (!grouped.result.ok) throw new Error(grouped.result.message);
}

// ------------------------------------------------------------------ agent

type Turn = () => Promise<{ content: Block[]; stopReason: StopReason }> | { content: Block[]; stopReason: StopReason };

/** Plays back a fixed conversation, so the preview has a session without a network. */
class ScriptedProvider implements Provider {
  readonly id = "anthropic";
  private calls = 0;

  constructor(private readonly turns: Turn[]) {}

  async stream(): Promise<ChatResult> {
    const turn = this.turns.shift();
    if (!turn) throw new Error("O roteiro da sessão de exemplo acabou.");
    const { content, stopReason } = await turn();
    this.calls += 1;
    return {
      message: { role: "assistant", content },
      stopReason,
      usage: { inputTokens: 3_800 + 900 * this.calls, outputTokens: 240 + 60 * this.calls, cacheReadTokens: 2_600, cacheWriteTokens: 0 },
      egressId: null,
    };
  }
}

let callId = 0;
const call = (name: string, input: unknown): Block => ({ type: "tool_call", id: `toolu_demo_${++callId}`, name, input });
const toolUse = (...content: Block[]) => ({ content, stopReason: "tool_use" as const });
const answer = (text: string) => ({ content: [{ type: "text" as const, text }], stopReason: "end_turn" as const });

interface AgentSeed {
  investigationId: string;
  ana: Entity;
  doc: string;
  api: string;
  /** An accepted claim the agent asks to promote. */
  occupationId: string;
}

/**
 * One session: a finished run that summarized the evidence, and a second one
 * that waits for the person to decide a request. Same runner as the app.
 */
async function seedAgentSession(db: SqlDriver, s: AgentSeed): Promise<void> {
  const steps = ["Ler o currículo e a resposta da API", "Comparar com o que a base já afirma", "Registrar o resumo com as fontes"];
  /** The plan with `doing` as the step in progress; past the end, all done. */
  const plan = (doing: number) => ({
    steps: steps.map((text, i) => ({ text, state: i < doing ? "done" : i === doing ? "doing" : "pending" })),
  });
  const summaryTitle = "Resumo das fontes primárias";
  /** The note the run just wrote, which the model would read from the tool result. */
  const noteId = async (title: string) => {
    const note = (await listNotes(db, { investigationId: s.investigationId })).find((n) => n.title === title);
    if (!note) throw new Error(`A sessão de exemplo não achou a nota ${title}.`);
    return note.id;
  };
  const provider = new ScriptedProvider([
    () =>
      toolUse(
        { type: "reasoning", summary: "Começo pelas duas fontes primárias e comparo com os atributos já aceitos." },
        call("update_plan", plan(0)),
        call("get_evidence", { evidenceId: s.doc, withText: true }),
        call("get_evidence", { evidenceId: s.api, withText: true }),
      ),
    () =>
      toolUse(
        call("update_plan", plan(2)),
        call("add_note", {
          kind: "observation",
          title: summaryTitle,
          body:
            "O currículo e a resposta da API concordam no nome, na cidade e no site example.org. " +
            "O currículo põe Ana na Empresa Exemplo Ltda desde 2021. Nenhuma das duas fontes fala do reddit.",
          entityIds: [s.ana.id],
        }),
      ),
    async () =>
      toolUse(
        call("cite_evidence", {
          evidenceId: s.doc,
          targetType: "note",
          targetId: await noteId(summaryTitle),
          stance: "supports",
          quote: "Engenheira de dados na Empresa Exemplo Ltda desde 2021",
        }),
        call("update_plan", plan(3)),
      ),
    () =>
      answer(
        "Resumi as duas fontes primárias numa nota, que espera sua revisão. Elas sustentam a ocupação e a cidade; " +
          "a conta do reddit continua sem evidência independente.",
      ),
    () =>
      toolUse(
        call("request_fact", {
          targetType: "attribute",
          id: s.occupationId,
          reason: "O currículo e a página da equipe confirmam a ocupação de forma independente.",
        }),
      ),
  ]);

  const runner = new AgentRunner({
    db,
    registry: createRegistry(TOOLS),
    provider: () => provider,
    userCtx: (reason) => ({ db, actor: "user", reason }),
    confirm: async () => true,
    llmCancel: async () => undefined,
  });
  const first = await runner.start({
    investigationId: s.investigationId,
    task: "summarize_evidence",
    prompt: "Resuma o que o currículo e a API dizem sobre Ana Exemplo",
  });
  await runner.wait(first.runId);
  const second = await runner.continueSession(first.sessionId, "A ocupação já pode virar fato?");
  await runner.wait(second.runId);
}

// ------------------------------------------------------------------ seed

export async function seedDemo(db: SqlDriver): Promise<void> {
  const user: Ctx = { db, actor: "user" };

  const inv = await createInvestigation(user, {
    title: "Caso exemplo: verificação de identidade",
    purpose: "Confirmar se as contas públicas ana_exemplo pertencem a Ana Exemplo da Silva. Caso fictício.",
    summary:
      "A conta do GitHub está confirmada pelo perfil público, pela captura e pela API. O Mastodon é provável pela bio; " +
      "o reddit segue como hipótese, sem evidência independente.",
  });
  const other = await createInvestigation(user, {
    title: "Due diligence fictícia",
    purpose: "Segundo caso de exemplo.",
  });
  const inCase = { investigationId: inv.id };

  const ana = (await createEntity(user, {
    type: "person",
    label: "Ana Exemplo",
    summary: "Pessoa fictícia usada na pré-visualização.",
    ...inCase,
    role: "subject",
  })).entity;
  const bruno = (await createEntity(user, { type: "person", label: "Bruno Exemplo", ...inCase, role: "related" })).entity;
  await createEntity(user, { type: "person", label: "Ana Exemplo", summary: "Homônima, sem ligação conhecida." });

  const gh = (await createEntity(user, { type: "account", data: { platform: "github", handle: "ana_exemplo" }, ...inCase })).entity;
  const masto = (await createEntity(user, { type: "account", data: { platform: "mastodon", handle: "anaexemplo" }, ...inCase })).entity;
  const email = (await createEntity(user, { type: "email", label: "ana@example.com", ...inCase })).entity;
  const domain = (await createEntity(user, { type: "domain", label: "example.org", ...inCase })).entity;
  const org = (await createEntity(user, { type: "organization", label: "Empresa Exemplo Ltda", ...inCase })).entity;
  const city = (await createEntity(user, { type: "location", label: "Cidade Fictícia", ...inCase })).entity;
  await createEntity(user, { type: "account", data: { platform: "github", handle: "bruno_exemplo" }, investigationId: other.id });

  const pageText =
    "Ana Exemplo · ana_exemplo. Engenheira de dados em Cidade Fictícia. Escreve sobre fotografia e dados abertos. Site: example.org";
  const page = await createEvidence(user, {
    kind: "webpage",
    title: "Perfil público (exemplo)",
    url: "https://example.com/ana_exemplo",
    tool: "captura manual",
    contentText: pageText,
    sha256: await sha256(pageText),
    entityIds: [ana.id, gh.id],
    ...inCase,
  });
  const scanText = "github: ana_exemplo (encontrado)\nmastodon: anaexemplo (encontrado)\nreddit: ana_exemplo (encontrado)";
  const scan = await createEvidence(user, {
    kind: "tool_output",
    title: "Busca de nome de usuário (exemplo)",
    tool: "busca de nome de usuário",
    contentText: scanText,
    sha256: await sha256(scanText),
    entityIds: [gh.id, masto.id],
    ...inCase,
  });

  // Files and answers collected over the last days, each with its hash.
  const shot = await createEvidence(user, {
    kind: "screenshot",
    title: "Captura do perfil ana_exemplo",
    url: "https://git.example/ana_exemplo",
    tool: "captura de tela",
    mime: "image/png",
    size: 412_386,
    filename: "perfil-ana_exemplo.png",
    sha256: await sha256("captura:perfil-ana_exemplo.png"),
    description: "Página inteira do perfil, com nome, cidade e link para example.org.",
    collectedAt: "2026-11-24T14:12:08.000Z",
    entityIds: [gh.id, ana.id],
    ...inCase,
  });
  const mastoShot = await createEvidence(user, {
    kind: "screenshot",
    title: "Captura do perfil @anaexemplo no Mastodon",
    url: "https://social.example/@anaexemplo",
    tool: "captura de tela",
    mime: "image/png",
    size: 298_731,
    filename: "mastodon-anaexemplo.png",
    sha256: await sha256("captura:mastodon-anaexemplo.png"),
    description: "Bio e últimas publicações sobre fotografia.",
    collectedAt: "2026-11-24T14:20:41.000Z",
    entityIds: [masto.id],
    ...inCase,
  });
  const docText =
    "Ana Exemplo da Silva. Engenheira de dados na Empresa Exemplo Ltda desde 2021. Cidade Fictícia. " +
    "Contato: ana@example.com. Portfólio: example.org.";
  const doc = await createEvidence(user, {
    kind: "document",
    title: "Currículo de Ana Exemplo da Silva",
    url: "https://example.org/curriculo.pdf",
    tool: "download",
    mime: "application/pdf",
    size: 186_204,
    filename: "curriculo-ana-exemplo.pdf",
    contentText: docText,
    sha256: await sha256(docText),
    publishedAt: "2025-08-02T12:00:00.000Z",
    collectedAt: "2026-11-25T09:47:30.000Z",
    entityIds: [ana.id, org.id],
    ...inCase,
  });
  const apiText = JSON.stringify(
    {
      login: "ana_exemplo",
      name: "Ana Exemplo",
      blog: "https://example.org",
      location: "Cidade Fictícia",
      created_at: "2019-03-14T12:00:00Z",
      public_repos: 23,
    },
    null,
    2,
  );
  const api = await createEvidence(user, {
    kind: "api_response",
    title: "Resposta da API de perfis para ana_exemplo",
    url: "https://api.example.com/users/ana_exemplo",
    tool: "requisição HTTP",
    mime: "application/json",
    size: apiText.length,
    filename: "ana_exemplo.json",
    contentText: apiText,
    sha256: await sha256(apiText),
    collectedAt: "2026-11-25T10:02:11.000Z",
    entityIds: [gh.id],
    ...inCase,
  });
  const teamText = "Equipe de dados: Ana Exemplo (engenharia de dados), Bruno Exemplo (produto).";
  const team = await createEvidence(user, {
    kind: "webpage",
    title: "Página da equipe da Empresa Exemplo Ltda",
    url: "https://empresa.example/equipe",
    tool: "captura manual",
    mime: "text/html",
    size: 48_312,
    contentText: teamText,
    sha256: await sha256(teamText),
    publishedAt: "2026-06-10T12:00:00.000Z",
    collectedAt: "2026-11-26T16:31:54.000Z",
    entityIds: [org.id, ana.id, bruno.id],
    ...inCase,
  });

  const cited = (...ids: string[]) => ({ evidenceIds: ids });
  await addAttribute(user, { entityId: ana.id, prop: "full_name", value: "Ana Exemplo da Silva", status: "fact", confidence: 90, ...cited(page.id, doc.id), ...inCase });
  const occupation = await addAttribute(user, {
    entityId: ana.id,
    prop: "occupation",
    value: "Engenheira de dados",
    status: "claim",
    confidence: 70,
    ...cited(page.id),
    ...inCase,
  });
  await addAttribute(user, { entityId: ana.id, prop: "location", value: "Cidade Fictícia", status: "claim", confidence: 60, ...cited(page.id, api.id), ...inCase });
  await addAttribute(user, { entityId: ana.id, prop: "interest", value: "Fotografia", status: "inference", confidence: 50, ...cited(mastoShot.id), ...inCase });
  await addAttribute(user, { entityId: gh.id, prop: "display_name", value: "Ana Exemplo", status: "fact", confidence: 95, ...cited(page.id, api.id) });
  await addAttribute(user, { entityId: gh.id, prop: "created_on", value: "2019-03-14", status: "fact", confidence: 90, ...cited(page.id, api.id) });
  await addAttribute(user, { entityId: masto.id, prop: "bio", value: "Dados abertos, fotografia e café.", status: "claim", evidenceIds: [scan.id, mastoShot.id] });

  await addRelation(user, { sourceId: ana.id, targetId: gh.id, type: "owns_account", status: "fact", confidence: 90, ...cited(page.id, shot.id, api.id), ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: masto.id, type: "owns_account", status: "claim", confidence: 65, ...cited(scan.id, mastoShot.id), ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: email.id, type: "uses_email", status: "claim", confidence: 55, ...cited(doc.id), ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: domain.id, type: "owns_domain", status: "inference", confidence: 45, ...cited(page.id), ...inCase });
  const worksAt = await addRelation(user, { sourceId: ana.id, targetId: org.id, type: "works_at", status: "claim", confidence: 50, ...cited(team.id), ...inCase });
  const livesIn = await addRelation(user, { sourceId: ana.id, targetId: city.id, type: "lives_in", status: "claim", confidence: 60, ...cited(page.id), ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: bruno.id, type: "knows", status: "inference", confidence: 40, ...cited(team.id), ...inCase });
  await addRelation(user, { sourceId: bruno.id, targetId: org.id, type: "works_at", status: "claim", confidence: 60, ...cited(team.id), ...inCase });

  // Citations that point at the exact passage.
  await cite(user, {
    evidenceId: doc.id,
    targetType: "attribute",
    targetId: occupation.id,
    stance: "supports",
    locator: "p. 1",
    quote: "Engenheira de dados na Empresa Exemplo Ltda desde 2021",
  });
  await cite(user, { evidenceId: team.id, targetType: "attribute", targetId: occupation.id, stance: "supports", quote: "Ana Exemplo (engenharia de dados)" });
  await cite(user, { evidenceId: doc.id, targetType: "relation", targetId: worksAt.id, stance: "supports", locator: "p. 1", quote: "Empresa Exemplo Ltda desde 2021" });
  await cite(user, { evidenceId: doc.id, targetType: "relation", targetId: livesIn.id, stance: "supports", locator: "p. 1", quote: "Cidade Fictícia" });
  await cite(user, { evidenceId: shot.id, targetType: "relation", targetId: livesIn.id, stance: "context", locator: "cabeçalho do perfil" });

  // What an agent run would leave behind: everything pending human review.
  const session = await createSession(user, {
    investigationId: inv.id,
    title: "Procure outras contas de ana_exemplo",
    ...DEFAULT_MODEL,
  });
  const run = await createRun(user, { sessionId: session.id, task: "username_search", budget: DEFAULT_BUDGET });
  const agent: Ctx = { db, actor: `agent:${run.id}` };
  const reddit = (await createEntity(agent, { type: "account", data: { platform: "reddit", handle: "ana_exemplo" }, ...inCase })).entity;
  await addRelation(agent, {
    sourceId: ana.id,
    targetId: reddit.id,
    type: "owns_account",
    status: "hypothesis",
    confidence: 30,
    evidenceIds: [scan.id],
    ...inCase,
  });
  await addAttribute(agent, { entityId: ana.id, prop: "birth_date", value: "1990", status: "hypothesis", confidence: 20, ...inCase });
  await seedToolRun(user, inv.id);

  await createNote(user, {
    investigationId: inv.id,
    kind: "note",
    title: "Contexto",
    body: "Caso de demonstração. Nenhuma pessoa real está envolvida.",
    entityIds: [ana.id],
  });
  await createNote(agent, {
    investigationId: inv.id,
    kind: "hypothesis",
    title: "Mesma pessoa no reddit?",
    body: "O nome de usuário coincide, mas nome igual não prova identidade. Falta evidência independente.",
    confidence: 30,
    entityIds: [ana.id, reddit.id],
  });
  await closeRun(user, run.id, "completed");
  await createNote(user, {
    investigationId: inv.id,
    kind: "observation",
    body: "As contas do github e do mastodon citam os mesmos interesses.",
    entityIds: [gh.id, masto.id],
  });

  await addTag(user, "investigation", [inv.id], "identidade");
  await addTag(user, "investigation", [inv.id], "prioridade alta");
  await addTag(user, "entity", [ana.id], "alvo principal");
  await addTag(user, "evidence", [doc.id, api.id], "fonte primária");

  await seedCanvas(user, inv.id, {
    ana,
    bruno,
    gh,
    masto,
    email,
    domain,
    org,
    city,
    evidence: { page: page.id, doc: doc.id, api: api.id },
  });
  await seedAgentSession(db, { investigationId: inv.id, ana, doc: doc.id, api: api.id, occupationId: occupation.id });
  await createReport(user, { investigationId: inv.id, title: "Verificação de identidade de Ana Exemplo" });
}
