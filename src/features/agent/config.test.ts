import { describe, expect, it } from "vitest";
import { SEARCH_PROVIDER_KEY } from "@/agent/run-state";
import { MemoryDriver } from "@/lib/db/testing";
import { localOnlyKey, type SecretStatus } from "@/lib/ipc";
import { DEFAULT_BUDGET } from "@/repo/agent";
import { setSetting } from "@/repo/audit";
import {
  BUDGET_KEY,
  draftOf,
  extendBudget,
  firstModel,
  isLocalOnly,
  loadDefaults,
  MODEL_KEY,
  readDraft,
  suggestedModel,
  usableProviders,
} from "./config";

const secrets: SecretStatus[] = [
  { name: "anthropic", configured: false },
  { name: "openai", configured: true },
  { name: "brave", configured: true },
];

describe("usableProviders", () => {
  it("offers what has a key and the local one", () => {
    expect(usableProviders(secrets, false)).toEqual(["openai", "ollama"]);
    expect(usableProviders([], false)).toEqual(["ollama"]);
  });

  it("offers only the local one when the investigation asks for it", () => {
    expect(usableProviders(secrets, true)).toEqual(["ollama"]);
  });

  it("offers abliteration.ai only with its key, and never to a local-only investigation", () => {
    const withKey: SecretStatus[] = [{ name: "abliteration", configured: true }];
    expect(usableProviders(withKey, false)).toEqual(["abliteration", "ollama"]);
    expect(usableProviders(withKey, true)).toEqual(["ollama"]);
    expect(usableProviders([{ name: "abliteration", configured: false }], false)).toEqual(["ollama"]);
  });
});

describe("firstModel", () => {
  const preferred = { provider: "anthropic", model: "claude-opus-5-5" } as const;

  it("keeps the default model when it can be used", () => {
    expect(firstModel(["anthropic", "ollama"], preferred)).toEqual(preferred);
  });

  it("asks for a name when no model of the provider is known", () => {
    expect(firstModel(["openai", "ollama"], preferred)).toEqual({ provider: "openai", model: "" });
  });

  it("starts abliteration.ai on its base model", () => {
    expect(firstModel(["abliteration", "ollama"], preferred)).toEqual({ provider: "abliteration", model: "abliterated-model" });
    expect(suggestedModel("abliteration")).toBe("abliterated-model");
    expect(suggestedModel("openrouter")).toBe("");
  });
});

describe("loadDefaults", () => {
  it("has initial values", async () => {
    expect(await loadDefaults(new MemoryDriver())).toEqual({
      model: { provider: "anthropic", model: "claude-opus-5-5" },
      budget: DEFAULT_BUDGET,
      searchProvider: "brave",
    });
  });

  it("reads what was saved", async () => {
    const db = new MemoryDriver();
    const ctx = { db, actor: "user" } as const;
    await setSetting(ctx, MODEL_KEY, { provider: "ollama", model: "qwen3" });
    await setSetting(ctx, BUDGET_KEY, { steps: 10, networkCalls: 0, minutes: 5, tokens: 1000 });
    await setSetting(ctx, SEARCH_PROVIDER_KEY, "exa");
    expect(await loadDefaults(db)).toEqual({
      model: { provider: "ollama", model: "qwen3" },
      budget: { steps: 10, networkCalls: 0, minutes: 5, tokens: 1000 },
      searchProvider: "exa",
    });
  });

  it("falls back when what was saved makes no sense", async () => {
    const db = new MemoryDriver();
    const ctx = { db, actor: "user" } as const;
    await setSetting(ctx, MODEL_KEY, { provider: "outro", model: "x" });
    await setSetting(ctx, BUDGET_KEY, { steps: -1, minutes: "muitos", tokens: 0 });
    await setSetting(ctx, SEARCH_PROVIDER_KEY, "outro");
    const defaults = await loadDefaults(db);
    expect(defaults.model.provider).toBe("anthropic");
    expect(defaults.budget).toEqual(DEFAULT_BUDGET);
    expect(defaults.searchProvider).toBe("brave");
  });
});

describe("isLocalOnly", () => {
  it("is off until the investigation asks for it", async () => {
    const db = new MemoryDriver();
    const ctx = { db, actor: "user" } as const;
    expect(await isLocalOnly(db, "inv")).toBe(false);
    expect(await isLocalOnly(db, null)).toBe(false);
    await setSetting(ctx, localOnlyKey("inv"), true);
    expect(await isLocalOnly(db, "inv")).toBe(true);
    expect(await isLocalOnly(db, "outra")).toBe(false);
  });

  it("counts a value it does not know", async () => {
    const db = new MemoryDriver();
    await setSetting({ db, actor: "user" }, localOnlyKey("inv"), "sim");
    expect(await isLocalOnly(db, "inv")).toBe(true);
  });
});

it("extends each limit, and only the ceilings that exist", () => {
  const spent = { ...DEFAULT_BUDGET, tokens: 1000, autoNetwork: true };
  expect(extendBudget(spent, DEFAULT_BUDGET)).toEqual({
    steps: 50,
    networkCalls: 80,
    minutes: 30,
    tokens: 2000,
    costMicroUsd: undefined,
    autoNetwork: true,
  });
});

describe("the budget form", () => {
  it("goes there and back", () => {
    const budget = { steps: 10, networkCalls: 0, minutes: 5, tokens: 1000, costMicroUsd: 1_500_000 };
    expect(draftOf(budget)).toEqual({ steps: "10", networkCalls: "0", minutes: "5", tokens: "1000", cost: "1,5" });
    expect(readDraft(draftOf(budget)).budget).toEqual(budget);
    expect(readDraft(draftOf(DEFAULT_BUDGET)).budget).toEqual(DEFAULT_BUDGET);
  });

  it("says what is wrong with each field", () => {
    const { budget, errors } = readDraft({ steps: "0", networkCalls: "", minutes: "1.5", tokens: "x", cost: "grátis" });
    expect(budget).toBeNull();
    expect(Object.keys(errors ?? {}).sort()).toEqual(["cost", "minutes", "networkCalls", "steps", "tokens"]);
  });
});
