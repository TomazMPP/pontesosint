import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUi } from "@/app/store";
import { toast } from "@/components/ui/toast";
import { usePanel } from "@/features/agent/panel-store";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "@/repo/core";
import { createInvestigation, deleteInvestigation, updateInvestigation } from "@/repo/investigations";
import { openInPanel } from "./ApprovalsTab";

// The app's driver is not needed: each open gets the test one.
vi.mock("@/lib/db", () => ({ db: null }));

let db: MemoryDriver;
let user: Ctx;
let current: string;
const show = vi.spyOn(toast, "show").mockReturnValue("");

beforeEach(async () => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  show.mockClear();
  current = (await createInvestigation(user, { title: "Atual" })).id;
  useUi.getState().setInvestigation(current);
  useUi.getState().setRightPanel(null);
  usePanel.setState({ open: {} });
});

describe("opening a session of the queue in the agent panel", () => {
  it("makes its open case active and shows the session there", async () => {
    const paused = await createInvestigation(user, { title: "Pausada" });
    await updateInvestigation(user, paused.id, { status: "paused" });
    await openInPanel(db, { investigationId: paused.id, sessionId: "s1" });
    expect(useUi.getState().investigationId).toBe(paused.id);
    expect(useUi.getState().rightPanel).toBe("agent");
    expect(usePanel.getState().open).toEqual({ [paused.id]: "s1" });
    expect(show).not.toHaveBeenCalled();
  });

  it("goes back to the global base for a session without a case", async () => {
    await openInPanel(db, { investigationId: null, sessionId: "s1" });
    expect(useUi.getState().investigationId).toBeNull();
    expect(usePanel.getState().open).toEqual({ none: "s1" });
  });

  it("keeps the current case when the session's case closed since the queue was read", async () => {
    const closed = await createInvestigation(user, { title: "Encerrada" });
    await updateInvestigation(user, closed.id, { status: "closed" });
    const archived = await createInvestigation(user, { title: "Arquivada" });
    await updateInvestigation(user, archived.id, { status: "archived" });
    // Deleted: the status alone would say open.
    const deleted = await createInvestigation(user, { title: "Excluída" });
    await deleteInvestigation(user, deleted.id);
    const notes = {
      [closed.id]: "Investigação encerrada: reabra-a para aprovar, ou rejeite o pedido aqui.",
      [archived.id]: "Investigação arquivada: reabra-a para aprovar, ou rejeite o pedido aqui.",
      [deleted.id]: "Investigação excluída: restaure-a para aprovar, ou rejeite o pedido aqui.",
      sumiu: "Investigação não encontrada: rejeite o pedido aqui.",
    };
    for (const [id, note] of Object.entries(notes)) {
      show.mockClear();
      await openInPanel(db, { investigationId: id, sessionId: "s1" });
      expect(useUi.getState().investigationId).toBe(current);
      expect(useUi.getState().rightPanel).toBeNull();
      expect(usePanel.getState().open).toEqual({});
      expect(show).toHaveBeenCalledExactlyOnceWith("A sessão não abriu no painel", note);
    }
  });
});
