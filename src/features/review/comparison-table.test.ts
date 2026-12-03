/** The comparison as the review shows it: rendered to markup, without a browser. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "@/repo/core";
import { createEntity } from "@/repo/entities";
import { getPair } from "@/repo/matches";
import { ComparisonTable } from "./ComparisonTable";

describe("the comparison table", () => {
  it("heads each column with the record's name: an account says its platform", async () => {
    const db = new MemoryDriver();
    const user: Ctx = { db, actor: "user" };
    const account = async (platform: string) =>
      (await createEntity(user, { type: "account", label: "@ana", data: { platform } })).entity;
    const [github, gitlab] = [await account("github"), await account("gitlab")];

    const pair = await getPair(db, github.id, gitlab.id);
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ComparisonTable, { pair })));
    const heads = [...html.matchAll(/<th scope="col"[^>]*>.*?<span class="truncate">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(heads.sort()).toEqual(["@ana (GitHub)", "@ana (GitLab)"]);
  });
});
