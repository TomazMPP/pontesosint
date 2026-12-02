import { expect, it } from "vitest";
import { getTask, TASKS } from "@/agent/tasks";
import { toolsByClass, usesNetwork } from "./tools";

it("groups every tool of a task by what it may do", () => {
  for (const task of TASKS) {
    expect(toolsByClass(task).flatMap((g) => g.names).sort()).toEqual([...task.tools].sort());
  }
  expect(toolsByClass(getTask("username_search")).map((g) => g.permission)).toEqual(["R0", "R1", "W1"]);
});

it("knows which tasks reach the network", () => {
  expect(TASKS.filter(usesNetwork).map((t) => t.id)).toEqual(["username_search"]);
});
