/** The tools of a task, as the person sees them before a session starts. */
import { createRegistry, TOOLS } from "@/agent/registry";
import type { AgentTask } from "@/agent/tasks";
import type { PermissionClass } from "@/agent/types";

export const registry = createRegistry(TOOLS);

const CLASSES: PermissionClass[] = ["R0", "R1", "W1", "W2"];

export function toolsByClass(task: AgentTask): { permission: PermissionClass; names: string[] }[] {
  return CLASSES.map((permission) => ({
    permission,
    names: task.tools.filter((name) => registry.get(name)?.permission === permission),
  })).filter((group) => group.names.length > 0);
}

export function usesNetwork(task: AgentTask): boolean {
  return task.tools.some((name) => registry.get(name)?.permission === "R1");
}
