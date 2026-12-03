/** The entity picker's trigger, rendered to markup without a browser. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Entity } from "@/domain/model";
import { Field } from "@/components/ui/input";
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

/** The first tag of `name`, and the value of one of its attributes. */
const tag = (html: string, name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`))?.[0] ?? "";
const attr = (el: string, name: string) => el.match(new RegExp(` ${name}="([^"]*)"`))?.[1];

/** The text the element of `id` holds, as a reader joins it. */
function textOf(html: string, id: string): string {
  const start = html.indexOf(` id="${id}"`);
  if (start < 0) return "";
  const open = html.lastIndexOf("<", start);
  const name = html.slice(open + 1).match(/^\w+/)?.[0] ?? "";
  let depth = 0;
  let end = open;
  // Walks the nested tags of the same name to the one that closes it.
  for (const m of html.slice(open).matchAll(new RegExp(`<(/?)${name}\\b[^>]*>`, "g"))) {
    depth += m[1] ? -1 : 1;
    end = open + m.index + m[0].length;
    if (depth === 0) break;
  }
  return html
    .slice(open, end)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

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

describe("the name of the entity picker's trigger", () => {
  const ana = pickedEntity(entity({ data: { platform: "github" } }));
  const inField = (value: PickedEntity | null) =>
    renderToStaticMarkup(
      createElement(Field, {
        label: "Outra entidade",
        htmlFor: "outra",
        children: createElement(EntityPicker, { value, onChange: () => {} }),
      }),
    );

  it("joins the field's label and the entity picked", () => {
    const html = inField(ana);
    expect(attr(tag(html, "label"), "for")).toBe("outra");
    const button = tag(html, "button");
    expect(attr(button, "id")).toBe("outra");
    // The button's own id first: by itself it is named by the label, then the entity follows.
    const [self, value] = (attr(button, "aria-labelledby") ?? "").split(" ");
    expect(self).toBe("outra");
    expect(textOf(html, value)).toBe("@ana GitHub");
  });

  it("joins an aria-label and the entity picked", () => {
    const html = renderToStaticMarkup(
      createElement(EntityPicker, { value: ana, onChange: () => {}, "aria-label": "Entidade do cartão" }),
    );
    const button = tag(html, "button");
    expect(attr(button, "aria-label")).toBe("Entidade do cartão");
    const [self, value] = (attr(button, "aria-labelledby") ?? "").split(" ");
    expect(self).toBe(attr(button, "id"));
    expect(textOf(html, value)).toBe("@ana GitHub");
  });

  it("is the label alone while nothing is picked, and the content alone without a label", () => {
    expect(attr(tag(inField(null), "button"), "aria-labelledby")).toBeUndefined();
    // Named by what it shows: pointing at itself too would read the entity twice.
    expect(attr(tag(trigger(ana), "button"), "aria-labelledby")).toBeUndefined();
  });
});
