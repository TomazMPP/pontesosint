/** The entity picker's trigger, rendered to markup without a browser. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Entity } from "@/domain/model";
import { EntityPicker, pickedEntity, type PickedEntity } from "./entity-picker";

function entity(over: Partial<Entity>): Entity {
  return {
    id: "e1",
    type: "account",
    label: "@ana",
    dedupe_key: null,
    summary: null,
    data: {},
    origin: "user",
    origin_ref: null,
    review_state: "accepted",
    canonical_id: null,
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
    updated_by: "user",
    deleted_at: null,
    ...over,
  };
}

const trigger = (value: PickedEntity | null) =>
  renderToStaticMarkup(createElement(EntityPicker, { value, onChange: () => {} }));

describe("the entity picker", () => {
  it("shows the platform of a picked account beside its handle", () => {
    const html = trigger(pickedEntity(entity({ data: { platform: "github" } })));
    expect(html).toContain(">@ana</span>");
    expect(html).toContain(">GitHub</span>");
  });

  it("shows the handle alone when the platform is not known", () => {
    const html = trigger(pickedEntity(entity({})));
    expect(html).toContain(">@ana</span>");
    expect(html).not.toContain("GitHub");
  });
});
