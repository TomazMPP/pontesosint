/** Every tool the agent can have. A task names which ones a session gets. */
import { z } from "zod";
import { CANVAS_TOOLS } from "./tools/canvas";
import { IDENTITY_TOOLS } from "./tools/identity";
import { NETWORK_TOOLS } from "./tools/network";
import { READ_TOOLS } from "./tools/read";
import { REPORT_TOOLS } from "./tools/report";
import { REQUEST_TOOLS } from "./tools/requests";
import { WRITE_TOOLS } from "./tools/write";
import type { ToolDef, ToolSpec } from "./types";

export interface ToolRegistry {
  get(name: string): ToolDef | null;
  /** What the provider sends, in a fixed order so the prompt cache holds. */
  specs(names: string[]): ToolSpec[];
}

export function createRegistry(tools: ToolDef[]): ToolRegistry {
  const byName = new Map<string, ToolDef>();
  for (const tool of tools) {
    if (byName.has(tool.name)) throw new Error(`Ferramenta repetida: ${tool.name}`);
    byName.set(tool.name, tool);
  }
  return {
    get: (name) => byName.get(name) ?? null,
    specs: (names) =>
      [...names].sort().map((name) => {
        const tool = byName.get(name);
        if (!tool) throw new Error(`Ferramenta desconhecida: ${name}`);
        const { $schema: _, ...inputSchema } = z.toJSONSchema(tool.input);
        return { name, description: tool.description, inputSchema };
      }),
  };
}

/** A new tool is built with `agentTool` or `requestTool`, added here and named in a task. */
export const TOOLS: ToolDef[] = [
  ...READ_TOOLS,
  ...NETWORK_TOOLS,
  ...WRITE_TOOLS,
  ...REQUEST_TOOLS,
  ...CANVAS_TOOLS,
  ...REPORT_TOOLS,
  ...IDENTITY_TOOLS,
];
