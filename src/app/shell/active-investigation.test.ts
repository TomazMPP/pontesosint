import { beforeEach, describe, expect, it, vi } from "vitest";
import { openReportsOf } from "@/app/open-reports";
import { useUi } from "@/app/store";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "@/repo/core";
import { createInvestigation, deleteInvestigation, updateInvestigation } from "@/repo/investigations";
import { dropIfNotOpen } from "./active-investigation";

// The app's driver is not needed: each check gets the test one.
vi.mock("@/lib/db", () => ({ db: null }));

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  useUi.getState().setInvestigation(null);
});

async function activeAfterCheck(id: string): Promise<string | null> {
  useUi.getState().setInvestigation(id);
  await dropIfNotOpen(db, id);
  return useUi.getState().investigationId;
}

describe("the active investigation", () => {
  it("stays while the case is open", async () => {
    const active = await createInvestigation(user, { title: "Ativa" });
    const paused = await createInvestigation(user, { title: "Pausada" });
    await updateInvestigation(user, paused.id, { status: "paused" });
    expect(await activeAfterCheck(active.id)).toBe(active.id);
    expect(await activeAfterCheck(paused.id)).toBe(paused.id);
  });

  it("is dropped when the case is closed, archived, deleted or missing", async () => {
    const closed = await createInvestigation(user, { title: "Encerrada" });
    await updateInvestigation(user, closed.id, { status: "closed" });
    const archived = await createInvestigation(user, { title: "Arquivada" });
    await updateInvestigation(user, archived.id, { status: "archived" });
    // Deleted while active: the status alone would say open.
    const deleted = await createInvestigation(user, { title: "Excluída" });
    await deleteInvestigation(user, deleted.id);
    for (const id of [closed.id, archived.id, deleted.id, "sumiu"]) {
      expect(await activeAfterCheck(id)).toBeNull();
    }
  });

  it("is dropped when another screen makes a closed case active", async () => {
    const closed = await createInvestigation(user, { title: "Encerrada" });
    await updateInvestigation(user, closed.id, { status: "closed" });
    openReportsOf(closed.id, () => {});
    expect(useUi.getState().investigationId).toBe(closed.id);
    await dropIfNotOpen(db, closed.id);
    expect(useUi.getState().investigationId).toBeNull();
  });

  it("is left alone when the person chose another case meanwhile, or the check was dropped", async () => {
    const closed = await createInvestigation(user, { title: "Encerrada" });
    await updateInvestigation(user, closed.id, { status: "closed" });
    useUi.getState().setInvestigation("outra");
    await dropIfNotOpen(db, closed.id);
    expect(useUi.getState().investigationId).toBe("outra");

    useUi.getState().setInvestigation(closed.id);
    await dropIfNotOpen(db, closed.id, () => false);
    expect(useUi.getState().investigationId).toBe(closed.id);
  });

  it("stays when the base cannot be read", async () => {
    const broken = { select: () => Promise.reject(new Error("fora do ar")) } as unknown as MemoryDriver;
    useUi.getState().setInvestigation("caso");
    await dropIfNotOpen(broken, "caso");
    expect(useUi.getState().investigationId).toBe("caso");
  });
});
