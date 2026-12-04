import { describe, expect, it } from "vitest";
import { defaultTask, getTask } from "./tasks";

describe("the task a new session starts on", () => {
  it("works on the investigation when there is one", () => {
    expect(defaultTask(true)).toBe("investigate");
    expect(defaultTask(false)).toBe("username_search");
  });

  it("can propose and ask for decisions, but not reach the network", () => {
    const { tools } = getTask("investigate");
    for (const name of ["propose_entity", "propose_attribute", "propose_relation", "request_merge", "request_fact"]) {
      expect(tools).toContain(name);
    }
    for (const name of ["web_search", "fetch_url", "username_scan"]) expect(tools).not.toContain(name);
  });
});
