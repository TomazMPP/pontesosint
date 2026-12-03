import { describe, expect, it } from "vitest";
import { createRegistry, TOOLS } from "./registry";
import { getTask, MAX_TASK_TOOLS, TASKS } from "./tasks";

const registry = createRegistry(TOOLS);

/** Names that would let a model pick who acts or where. */
const PERSON_ONLY_NAMES = ["actor", "ctx", "canvasId", "canvas_id", "runId", "run_id", "origin", "reviewState", "review_state"];

/** What a JSON schema lets a model send, counted over every level. */
function schemaFacts(schema: unknown): { fields: string[]; enums: string[]; closed: boolean; optional: number; unions: number } {
  const facts = { fields: [] as string[], enums: [] as string[], closed: true, optional: 0, unions: 0 };
  visit(schema);
  return facts;

  function visit(node: unknown): void {
    if (Array.isArray(node)) return node.forEach(visit);
    if (node === null || typeof node !== "object") return;
    const { properties, required = [], enum: values = [], ...rest } = node as {
      properties?: Record<string, unknown>;
      required?: string[];
      enum?: string[];
      type?: unknown;
      anyOf?: unknown;
      oneOf?: unknown;
      additionalProperties?: unknown;
    };
    facts.enums.push(...values);
    if (rest.anyOf || rest.oneOf || Array.isArray(rest.type)) facts.unions += 1;
    if (properties) {
      const names = Object.keys(properties);
      facts.fields.push(...names);
      facts.optional += names.filter((name) => !required.includes(name)).length;
      if (rest.additionalProperties !== false) facts.closed = false;
      Object.values(properties).forEach(visit);
    }
    Object.values(rest).forEach(visit);
  }
}

describe("the tools of a task", () => {
  it.each(TASKS.map((task) => [task.id, task.tools] as const))("%s fits in one request of the strictest API", (_, tools) => {
    expect(new Set(tools).size).toBe(tools.length);
    expect(tools.length).toBeLessThanOrEqual(MAX_TASK_TOOLS);
    const facts = registry.specs(tools).map((spec) => schemaFacts(spec.inputSchema));
    const total = (key: "optional" | "unions") => facts.reduce((sum, f) => sum + f[key], 0);
    expect(total("optional")).toBeLessThanOrEqual(24);
    expect(total("unions")).toBeLessThanOrEqual(16);
  });

  it("go in a fixed order, so the prompt cache holds", () => {
    const { tools } = getTask("draft_section");
    expect(registry.specs([...tools].reverse())).toEqual(registry.specs(tools));
  });

  it("are all known, and a task that does not exist is refused", () => {
    expect(() => registry.specs(["sql_select"])).toThrow("Ferramenta desconhecida: sql_select");
    expect(() => getTask("outra")).toThrow("Tarefa desconhecida.");
    expect(() => createRegistry([TOOLS[0], TOOLS[0]])).toThrow("Ferramenta repetida");
  });
});

describe("what a model can ask for", () => {
  it.each(TOOLS.map((tool) => [tool.name, tool] as const))("%s takes no actor, context or canvas and only known fields", (name, tool) => {
    const { fields, closed, enums } = schemaFacts(registry.specs([name])[0].inputSchema);
    expect(fields.filter((field) => PERSON_ONLY_NAMES.includes(field))).toEqual([]);
    expect(closed).toBe(true);
    if (tool.permission !== "W2") expect(enums).not.toContain("fact");
    expect(enums).not.toContain("accepted");
  });

  it("reaches fact by one request only, which a person decides", () => {
    expect(TOOLS.filter((t) => schemaFacts(registry.specs([t.name])[0].inputSchema).enums.includes("fact"))).toEqual([]);
    expect(registry.get("request_fact")).toMatchObject({ permission: "W2", dbPermission: "sensitive" });
  });

  it("has a class that matches what is kept in the log", () => {
    const pairs = new Set(TOOLS.map((t) => `${t.permission} ${t.dbPermission}`));
    expect([...pairs].sort()).toEqual(["R0 read", "R1 network", "W1 write", "W2 destructive", "W2 sensitive"]);
  });
});
