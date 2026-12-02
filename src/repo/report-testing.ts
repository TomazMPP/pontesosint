/** Test-only: an investigation with what reports talk about. Never imported by app code. */
import { MemoryDriver } from "@/lib/db/testing";
import {
  SECTION_KEYS,
  type BlockNode,
  type CitationNode,
  type InlineNode,
  type ReportDoc,
  type SectionKey,
  type StatementRef,
  type SuggestionNode,
} from "@/domain/report/doc";
import { insertStmt, type Ctx } from "./core";
import { createEntity } from "./entities";
import { createEvidence } from "./evidence";
import { createInvestigation } from "./investigations";
import { addAttribute } from "./statements";

export const HASH = "a".repeat(64);

/** One subject with one accepted claim, resting on one page. */
export async function reportFixture() {
  const db = new MemoryDriver();
  const user: Ctx = { db, actor: "user" };
  const investigation = await createInvestigation(user, { title: "Caso Ponte", purpose: "Checar um perfil" });
  const { entity: ana } = await createEntity(user, {
    type: "person",
    label: "Ana",
    investigationId: investigation.id,
    role: "subject",
  });
  const page = await createEvidence(user, {
    kind: "webpage",
    title: "Perfil público",
    url: "https://exemplo.org/ana",
    sha256: HASH,
    collectedAt: "2026-11-30T10:00:00.000Z",
    investigationId: investigation.id,
  });
  const city = await addAttribute(user, {
    entityId: ana.id,
    prop: "location",
    value: "Recife",
    investigationId: investigation.id,
    evidenceIds: [page.id],
  });
  return { db, user, investigation, ana, page, city };
}
export type Fixture = Awaited<ReturnType<typeof reportFixture>>;

export function words(text: string): InlineNode {
  return { type: "text", text };
}

export function cites(evidenceId: string, statement?: StatementRef, sha256: string | null = HASH): CitationNode {
  return { type: "citation", attrs: { evidenceId, evidenceSha256: sha256, ...(statement && { statement }) } };
}

export function para(...content: InlineNode[]): BlockNode {
  return { type: "paragraph", content };
}

/** A document with every section, empty except for the given ones. */
export function docWith(
  investigationId: string,
  sections: Partial<Record<SectionKey, (BlockNode | SuggestionNode)[]>>,
): ReportDoc {
  return {
    schemaVersion: 1,
    meta: { title: "Relatório", investigationId },
    content: {
      type: "doc",
      content: SECTION_KEYS.map((key) => ({ type: "section", attrs: { key }, content: sections[key] ?? [] })),
    },
  };
}

/** A finished WhatsMyName run. */
export async function wmnRun(db: MemoryDriver, investigationId: string, id = "run1") {
  const run = {
    id,
    investigation_id: investigationId,
    tool: "wmn",
    input: "{}",
    created_at: "2026-11-30T09:00:00.000Z",
  };
  await db.batch([insertStmt("tool_run", run)]);
  return { db, actor: `tool:${id}` } as Ctx;
}
