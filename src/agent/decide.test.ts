/** What the native dialog of a critical request says, and how it is cut. */
import { beforeEach, describe, expect, it } from "vitest";
import { listRunApprovals, type Approval } from "@/repo/approvals";
import { createEntity } from "@/repo/entities";
import { addAttribute } from "@/repo/statements";
import { decideRequest } from "./decide";
import { createRegistry, TOOLS } from "./registry";
import { calls, Harness } from "./testing";
import type { EgressPreview } from "./types";

/** Characters the native dialog counts: code points. */
const length = (text: string) => Array.from(text).length;

/** Whether every marker is whole: with the whole ones taken out, no bracket or plus sign is left. */
const wholeMarkers = (text: string) => !/[[\]+]/.test(text.replace(/\[U\+[0-9A-F]{4,6}\]/g, ""));

let h: Harness;
let attributeId: string;

beforeEach(async () => {
  h = new Harness();
  const { entity } = await createEntity(h.user, { type: "person", label: "Ana Souza" });
  attributeId = (await addAttribute(h.user, { entityId: entity.id, prop: "city", value: "Recife" })).id;
});

/** A real pending request to promote the attribute, as the model asked for it. */
async function pending(): Promise<Approval> {
  const runId = await h.run(
    { task: "summarize_evidence", prompt: "Resuma" },
    calls([["request_fact", { targetType: "attribute", id: attributeId, reason: "Duas fontes." }]]),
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
