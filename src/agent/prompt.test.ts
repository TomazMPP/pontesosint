import { describe, expect, it } from "vitest";
import { systemPrompt } from "./prompt";
import { getTask } from "./tasks";

const inv = { id: "i1", title: "Caso" };

describe("the system prompt", () => {
  it("names the task that has a tool this one lacks", () => {
    const prompt = systemPrompt(getTask("resolve_identities"), inv);
    expect(prompt).toContain("Ferramentas que só outras tarefas têm:");
    expect(prompt).toMatch(/- Trabalhar na investigação: [^\n]*propose_entity/);
    expect(prompt).toMatch(/- Pesquisar username: [^\n]*web_search/);
  });

  it("lists only the tools the task lacks", () => {
    const prompt = systemPrompt(getTask("investigate"), inv);
    expect(prompt).not.toContain("- Resolver identidades:");
    expect(prompt).not.toContain("- Rascunhar seção:");
    const line = prompt.split("\n").find((l) => l.startsWith("- Pesquisar username:"));
    expect(line).toBe("- Pesquisar username: web_search, fetch_url, username_scan");
  });

  it("stays the same for the same task, so the cache holds", () => {
    expect(systemPrompt(getTask("investigate"), inv)).toBe(systemPrompt(getTask("investigate"), inv));
  });
});
