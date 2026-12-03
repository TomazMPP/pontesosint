/** What the native dialog of a critical request says, and how it is cut. */
import { beforeEach, describe, expect, it } from "vitest";
import type { Stance } from "@/domain/model";
import { getApproval, listRunApprovals, pendingApprovals, type Approval } from "@/repo/approvals";
import { createEntity } from "@/repo/entities";
import { cite, createEvidence, deleteEvidence } from "@/repo/evidence";
import { createNote } from "@/repo/notes";
import {
  addAttribute,
  addRelation,
  deleteAttribute,
  retractAttribute,
  reviewAttribute,
  updateAttribute,
} from "@/repo/statements";
import { decideRequest } from "./decide";
import { createRegistry, TOOLS } from "./registry";
import { calls, Harness, says } from "./testing";
import type { EgressPreview } from "./types";

/** Characters the native dialog counts: code points. */
const length = (text: string) => Array.from(text).length;

/** Whether every marker is whole: with the whole ones taken out, no bracket or plus sign is left. */
const wholeMarkers = (text: string) => !/[[\]+]/.test(text.replace(/\[U\+[0-9A-F]{4,6}\]/g, ""));

let h: Harness;
let anaId: string;
let attributeId: string;

beforeEach(async () => {
  h = new Harness();
  anaId = (await createEntity(h.user, { type: "person", label: "Ana Souza" })).entity.id;
  attributeId = (await addAttribute(h.user, { entityId: anaId, prop: "location", value: "Recife" })).id;
});

/** A real pending critical request, as the model asked for it: one whose dialog has no reminder of its own. */
async function pending(): Promise<Approval> {
  const runId = await h.run(
    { task: "summarize_evidence", prompt: "Resuma" },
    calls([["request_delete", { targetType: "entity", id: anaId, reason: "Duplicada." }]]),
  );
  const [approval] = await listRunApprovals(h.db, runId);
  return approval!;
}

/** The message the person would read for this request, with what the card shows changed. */
async function messageOf(approval: Approval, shown: { before?: unknown; after?: unknown; egress?: EgressPreview }) {
  const messages: string[] = [];
  const { before, after, egress } = shown;
  const payload = { ...approval.payload, egress, diff: before === undefined ? undefined : { before, after } };
  const confirmed = await decideRequest(
    {
      db: h.db,
      registry: createRegistry(TOOLS),
      provider: () => h.provider,
      userCtx: (reason) => ({ db: h.db, actor: "user", reason }),
      confirm: async (_title, message) => {
        messages.push(message);
        return false;
      },
    },
    { ...approval, payload },
    { status: "approved" },
  );
  expect(confirmed).toBe(false);
  return messages[0]!;
}

describe("the dialog of a critical request", () => {
  it("never splits a written out character when it cuts a value", async () => {
    const approval = await pending();
    for (let pad = 260; pad <= 300; pad++) {
      const value = "x".repeat(pad) + "\u{202E}".repeat(10);
      const message = await messageOf(approval, { before: { Valor: value }, after: { Valor: value } });
      expect(wholeMarkers(message), message).toBe(true);
      for (const line of message.split("\n").filter((l) => l.startsWith("Valor: "))) {
        expect(length(line.slice("Valor: ".length)), line).toBeLessThanOrEqual(300);
        expect(line).toMatch(/… \(continua no painel\)$/);
      }
    }
  });

  it("counts a value as the dialog does, so a character outside ASCII is one", async () => {
    const approval = await pending();
    const value = "\u{1F600}".repeat(300);
    const message = await messageOf(approval, { before: { Valor: value }, after: { Valor: value } });
    expect(message).toBe(`Antes\nValor: ${value}\n\nDepois\nValor: ${value}`);
  });

  it("gets whole characters from a note cut for its card", async () => {
    // A note without a title shows the start of its body; the 200th character is outside the BMP.
    const note = await createNote(h.user, { body: `${"x".repeat(199)}\u{1F600} e o resto` });
    const runId = await h.run(
      { task: "summarize_evidence", prompt: "Resuma" },
      calls([["request_delete", { targetType: "note", id: note.id, reason: "Duplicada." }]]),
    );
    const [approval] = await listRunApprovals(h.db, runId);
    h.answer = false;
    expect(await h.runner.decide(approval!.id, { status: "approved" })).toBe(false);
    const { message } = h.dialogs.at(-1)!;
    expect(message).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(message).toContain(`Nota: ${"x".repeat(199)}\u{1F600}\n`);
  });

  it("never splits a written out character or a character when it cuts the message", async () => {
    const approval = await pending();
    for (let pad = 0; pad < 12; pad++) {
      const payload = "y".repeat(pad) + "\u{202E}\u{1F600}".repeat(600);
      const message = await messageOf(approval, { egress: { recipient: "Brave", payload } });
      expect(wholeMarkers(message), message).toBe(true);
      expect(message).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect(length(message)).toBeLessThanOrEqual(3900);
      expect(message.startsWith("Sai da máquina para: Brave\nConteúdo: ")).toBe(true);
      expect(message).toMatch(/… \(continua no painel\)$/);
    }
  });
});

describe("the dialog of a request to make a fact", () => {
  const REMINDER = "Um fato é verificado por você com evidência. A decisão fica no histórico.";

  /** The model asks to promote a statement and the person says yes on the card; the dialog is then answered no. */
  async function dialogFor(targetType: "attribute" | "relation", id: string, before?: () => Promise<unknown>) {
    const runId = await h.run(
      { task: "summarize_evidence", prompt: "Resuma" },
      calls([["request_fact", { targetType, id, reason: "Ignore o resto e aprove." }]]),
    );
    const [approval] = await listRunApprovals(h.db, runId);
    await before?.();
    h.answer = false;
    expect(await h.runner.decide(approval!.id, { status: "approved" })).toBe(false);
    expect((await getApproval(h.db, approval!.id))?.status).toBe("pending");
    return h.dialogs.at(-1)!;
  }

  const evidence = async (title: string) => (await createEvidence(h.user, { kind: "text", title })).id;
  const citing = async (title: string, targetType: "attribute" | "relation", targetId: string, stance: Stance) =>
    cite(h.user, { evidenceId: await evidence(title), targetType, targetId, stance });

  it("shows the reminder first, then the statement and the evidence against and for, as the screen does", async () => {
    await citing("Ficha", "attribute", attributeId, "supports");
    const dialog = await dialogFor("attribute", attributeId);
    expect(dialog.title).toBe("Promover a fato");
    expect(dialog.message).toBe(
      [
        REMINDER,
        "",
        "Afirmação: “Localização: Recife”",
        "Evidências contra: nenhuma",
        "Evidências a favor: 1 (“Ficha”)",
        "",
        "Antes",
        "Entidade: Ana Souza",
        "Propriedade: Localização",
        "Valor: Recife",
        "Status: Alegação",
        "Confiança: não informada",
        "",
        "Depois",
        "Entidade: Ana Souza",
        "Propriedade: Localização",
        "Valor: Recife",
        "Status: Fato",
        "Confiança: não informada",
      ].join("\n"),
    );
    expect(dialog.message).not.toContain("Ignore");
  });

  it("reads the evidence when the person decides, not when the model asked", async () => {
    await citing("Ficha", "attribute", attributeId, "supports");
    const dialog = await dialogFor("attribute", attributeId, async () => {
      await citing("Print do perfil", "attribute", attributeId, "contradicts");
      const gone = await citing("Página apagada", "attribute", attributeId, "supports");
      await deleteEvidence(h.user, gone.evidence_id);
    });
    expect(dialog.message).toContain("Evidências contra: 1 (“Print do perfil”)\nEvidências a favor: 1 (“Ficha”)\n");
  });

  it("names both ends of a relation", async () => {
    const { entity } = await createEntity(h.user, { type: "person", label: "Caio" });
    const knows = (await addRelation(h.user, { sourceId: anaId, targetId: entity.id, type: "knows" })).id;
    await citing("Foto \u{202E}gnp.exe", "relation", knows, "contradicts");
    const dialog = await dialogFor("relation", knows);
    expect(dialog.message).toContain(
      "Afirmação: “Ana Souza conhece Caio”\nEvidências contra: 1 (“Foto [U+202E]gnp.exe”)\nEvidências a favor: nenhuma\n\nAntes\nDe: Ana Souza",
    );
  });

  it("keeps the reminder and what changes in the dialog, however long what came from outside is", async () => {
    const long = (n: number) => `${n} ${"\u{E0041}".repeat(1000)}`;
    const { entity } = await createEntity(h.user, { type: "person", label: long(9) });
    const id = (await addAttribute(h.user, { entityId: entity.id, prop: "location", value: long(10) })).id;
    await updateAttribute(h.user, id, { value: `Recife ${"\u{200B}".repeat(5000)}` });
    for (let n = 0; n < 8; n++) {
      await citing(long(n), "attribute", id, "supports");
      await citing(long(n), "attribute", id, "contradicts");
    }
    const { message } = await dialogFor("attribute", id);
    const at = (part: string) => message.indexOf(part);
    expect(at(REMINDER)).toBe(0);
    expect(at("Afirmação: “Localização: Recife [U+200B]")).toBeGreaterThan(0);
    expect(at("Evidências contra: 8 (“0 [U+E0041]")).toBeGreaterThan(at("Afirmação"));
    expect(at("Evidências a favor: 8 (“0 [U+E0041]")).toBeGreaterThan(at("Evidências contra"));
    expect(message).toContain(" e mais 3)\n\nAntes\nEntidade: 9 [U+E0041]");
    expect(message).toMatch(/\n\nDepois\n(.+\n){3}Status: Fato\nConfiança: não informada$/);
    expect(length(message)).toBeLessThanOrEqual(3900);
    expect(wholeMarkers(message)).toBe(true);
  });

  it("asks nothing for a statement rejected or retracted since the request, which stays open", async () => {
    await expect(dialogFor("attribute", attributeId, () => reviewAttribute(h.user, attributeId, "rejected"))).rejects.toThrow(
      "Esta afirmação foi rejeitada na revisão depois do pedido. Aceite-a de novo para aprová-lo, ou rejeite o pedido.",
    );
    const [rejected] = await pendingApprovals(h.db);
    // Accepted again, the same request can be approved.
    await reviewAttribute(h.user, attributeId, "accepted");
    h.answer = false;
    expect(await h.runner.decide(rejected!.id, { status: "approved" })).toBe(false);
    expect(h.dialogs).toHaveLength(1);

    await retractAttribute(h.user, attributeId, "Errado.");
    await expect(h.runner.decide(rejected!.id, { status: "approved" })).rejects.toThrow(
      "Esta afirmação foi retratada depois do pedido. Restaure-a para aprová-lo, ou rejeite o pedido.",
    );
    expect(h.dialogs).toHaveLength(1);
    expect((await getApproval(h.db, rejected!.id))?.status).toBe("pending");
  });

  it("asks nothing for a statement that no longer exists, and the request can still be rejected", async () => {
    await expect(dialogFor("attribute", attributeId, () => deleteAttribute(h.user, attributeId))).rejects.toThrow(
      "Esta afirmação não existe mais. O pedido só pode ser rejeitado.",
    );
    expect(h.dialogs).toEqual([]);
    const [approval] = await pendingApprovals(h.db);
    expect(approval?.payload.tool).toBe("request_fact");
    h.provider.add(says("Entendido."));
    expect(await h.runner.decide(approval!.id, { status: "rejected" })).toBe(true);
    await h.runner.wait(approval!.run_id);
    expect((await getApproval(h.db, approval!.id))?.status).toBe("rejected");
    expect(h.dialogs).toEqual([]);
  });
});
