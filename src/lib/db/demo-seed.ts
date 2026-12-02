/**
 * Fictitious demo data for the dev browser preview. Every name, handle and
 * address below is invented; domains use the reserved example.* names.
 * Writes go through the real repositories, so audit, review states and the
 * agent guards behave exactly as in the app.
 */
import type { SqlDriver } from "./driver";
import type { Ctx } from "@/repo/core";
import { createInvestigation } from "@/repo/investigations";
import { createEntity } from "@/repo/entities";
import { addAttribute, addRelation } from "@/repo/statements";
import { createEvidence } from "@/repo/evidence";
import { createNote } from "@/repo/notes";

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function seedDemo(db: SqlDriver): Promise<void> {
  const user: Ctx = { db, actor: "user" };
  const agent: Ctx = { db, actor: "agent:demo" };

  const inv = await createInvestigation(user, {
    title: "Caso exemplo: verificação de identidade",
    purpose: "Dados fictícios para pré-visualizar a interface.",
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
    tool: "whatsmyname",
    contentText: scanText,
    sha256: await sha256(scanText),
    entityIds: [gh.id, masto.id],
    ...inCase,
  });

  const cite = { evidenceIds: [page.id] };
  await addAttribute(user, { entityId: ana.id, prop: "full_name", value: "Ana Exemplo da Silva", status: "fact", confidence: 90, ...cite, ...inCase });
  await addAttribute(user, { entityId: ana.id, prop: "occupation", value: "Engenheira de dados", status: "claim", confidence: 70, ...cite, ...inCase });
  await addAttribute(user, { entityId: ana.id, prop: "location", value: "Cidade Fictícia", status: "claim", confidence: 60, ...cite, ...inCase });
  await addAttribute(user, { entityId: ana.id, prop: "interest", value: "Fotografia", status: "inference", confidence: 50, ...inCase });
  await addAttribute(user, { entityId: gh.id, prop: "display_name", value: "Ana Exemplo", status: "fact", confidence: 95, ...cite });
  await addAttribute(user, { entityId: gh.id, prop: "created_on", value: "2019-03-14", status: "fact", confidence: 90, ...cite });
  await addAttribute(user, { entityId: masto.id, prop: "bio", value: "Dados abertos, fotografia e café.", status: "claim", evidenceIds: [scan.id] });

  await addRelation(user, { sourceId: ana.id, targetId: gh.id, type: "owns_account", status: "fact", confidence: 90, ...cite, ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: masto.id, type: "owns_account", status: "claim", confidence: 65, evidenceIds: [scan.id], ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: email.id, type: "uses_email", status: "claim", confidence: 55, ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: domain.id, type: "owns_domain", status: "inference", confidence: 45, ...cite, ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: org.id, type: "works_at", status: "claim", confidence: 50, ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: city.id, type: "lives_in", status: "claim", confidence: 60, ...cite, ...inCase });
  await addRelation(user, { sourceId: ana.id, targetId: bruno.id, type: "knows", status: "inference", confidence: 40, ...inCase });

  // What an agent run would leave behind: everything pending human review.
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
  await createNote(user, {
    investigationId: inv.id,
    kind: "observation",
    body: "As contas do github e do mastodon citam os mesmos interesses.",
    entityIds: [gh.id, masto.id],
  });
}
