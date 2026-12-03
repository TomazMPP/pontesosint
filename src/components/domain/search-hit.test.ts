/** How a search hit names the record a statement belongs to. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { entityName, propLabel } from "@/domain/model";
import type { SearchHit } from "@/repo/search";
import { HitText, ownerNameParts } from "./search-hit";

function hit(over: Partial<SearchHit>): SearchHit {
  return {
    kind: "attribute",
    entityType: null,
    refId: "a1",
    parentId: "e1",
    parentLabel: "@ana",
    parentType: "account",
    parentPlatform: "github",
    title: "username",
    titleHl: "username",
    snippet: "",
    platform: null,
    noteEntityId: null,
    status: "claim",
    confidence: null,
    reviewState: "accepted",
    origin: "user",
    retracted: false,
    updatedAt: null,
    score: 0,
    match: "word",
    ...over,
  };
}

/** The text of the title line, as a reader joins it. */
const lineOf = (h: SearchHit) =>
  renderToStaticMarkup(createElement(HitText, { hit: h }))
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]*>/g, "");

const owners: [string, Partial<SearchHit>, [string, string | null]][] = [
  ["an account says its platform", {}, ["@ana", "(GitHub)"]],
  ["an unknown platform as it is", { parentPlatform: "codeberg" }, ["@ana", "(codeberg)"]],
  ["a label that names the platform", { parentLabel: "github.com/ana" }, ["github.com/ana", null]],
  ["an account of another platform", { parentPlatform: "other" }, ["@ana", null]],
  ["an account without a platform", { parentPlatform: null }, ["@ana", null]],
  [
    "a person by the label",
    { parentLabel: "Ana Souza", parentType: "person", parentPlatform: null },
    ["Ana Souza", null],
  ],
];

describe("the owner of a statement", () => {
  it.each(owners)("names %s, as the agent's search does", (_, over, parts) => {
    const h = hit(over);
    expect(ownerNameParts(h)).toEqual(parts);
    // kb_search names the owner with entityName and these three fields.
    const name = entityName({ type: h.parentType!, label: h.parentLabel!, data: { platform: h.parentPlatform } });
    expect(parts.filter(Boolean).join(" ")).toBe(name);
  });

  it("goes by a placeholder when there is none", () => {
    expect(ownerNameParts(hit({ parentId: null, parentLabel: null, parentType: null, parentPlatform: null }))).toEqual([
      "Sem dono",
      null,
    ]);
  });

  it("reads on the line as the full name, then the field", () => {
    expect(lineOf(hit({}))).toBe(`@ana (GitHub) · ${propLabel("username")}`);
    expect(lineOf(hit({ parentPlatform: null }))).toBe(`@ana · ${propLabel("username")}`);
  });

  it("shows the platform muted, apart from the name", () => {
    const html = renderToStaticMarkup(createElement(HitText, { hit: hit({}) }));
    expect(html).toContain('>@ana<span class="text-muted-foreground"> (GitHub)</span>');
  });
});
