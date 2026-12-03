/** The card form starts from the card being edited, named as a fresh pick would be. */
import { describe, expect, it } from "vitest";
import type { Entity } from "@/domain/model";
import { cardEntity, formEntity } from "./EntityCardForm";

const account = {
  id: "e1",
  type: "account",
  label: "@ana",
  summary: null,
  data: { platform: "github" },
} as Entity;

describe("the entity card form", () => {
  it("starts an edited card with its account told apart by platform", () => {
    const picked = cardEntity({ entityId: "e1", fields: [] }, new Map([["e1", account]]));
    expect(picked).toEqual({ id: "e1", label: "@ana", type: "account", hint: "GitHub", data: { platform: "github" } });
  });

  it("starts empty for a new card, or when the entity is not known", () => {
    expect(cardEntity(null, new Map([["e1", account]]))).toBeNull();
    expect(cardEntity({ entityId: "e2", fields: [] }, new Map([["e1", account]]))).toBeNull();
    expect(cardEntity({ entityId: "e1", fields: [] }, undefined)).toBeNull();
  });

  it("fills an edited card in once the preview knows its entity", () => {
    const attrs = { entityId: "e1", fields: ["full_name"] };
    // The form may open before the preview loads, or before it reaches a card just added.
    expect(formEntity(null, attrs, undefined)).toBeNull();
    expect(formEntity(null, attrs, new Map())).toBeNull();
    expect(formEntity(null, attrs, new Map([["e1", account]]))).toMatchObject({ id: "e1", hint: "GitHub" });
  });

  it("keeps what the person picked over the card's entity", () => {
    const other = { id: "e2", label: "Bia", type: "person" as const };
    expect(formEntity(other, { entityId: "e1", fields: [] }, new Map([["e1", account]]))).toBe(other);
  });
});
