import { beforeEach, describe, expect, it } from "vitest";
import { useUi } from "./store";
import { openReportsOf } from "./open-reports";

describe("openReportsOf", () => {
  let went: string[];
  const navigate = (to: string) => went.push(to);

  beforeEach(() => {
    went = [];
    useUi.getState().setInvestigation(null);
  });

  it("makes the given case active when another one was", () => {
    useUi.getState().setInvestigation("inv-other");
    openReportsOf("inv-canvas", navigate);
    expect(useUi.getState().investigationId).toBe("inv-canvas");
    expect(went).toEqual(["/reports"]);
  });

  it("makes the given case active when none was", () => {
    openReportsOf("inv-canvas", navigate);
    expect(useUi.getState().investigationId).toBe("inv-canvas");
    expect(went).toEqual(["/reports"]);
  });

  it("keeps the case when it is already active", () => {
    useUi.getState().setInvestigation("inv-canvas");
    let changes = 0;
    const stop = useUi.subscribe(() => changes++);
    openReportsOf("inv-canvas", navigate);
    stop();
    expect(changes).toBe(0);
    expect(went).toEqual(["/reports"]);
  });
});
