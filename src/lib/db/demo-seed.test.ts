import { describe, expect, it } from "vitest";
import { WMN_OVERRIDES } from "@/domain/report/attribution";
import { listRuns, wmnOverrides } from "@/repo/tools";
import { seedDemo } from "./demo-seed";
import { MemoryDriver } from "./testing";

describe("the demo data", () => {
  it("has a WhatsMyName run that records the overrides this build ships", async () => {
    const db = new MemoryDriver();
    await seedDemo(db);
    const runs = (await listRuns(db)).filter((r) => r.tool === "wmn");
    expect(runs).toHaveLength(1);
    expect(await wmnOverrides(db, runs.map((r) => r.id))).toEqual([WMN_OVERRIDES.sha256]);
  });
});
