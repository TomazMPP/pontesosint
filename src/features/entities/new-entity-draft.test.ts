import { describe, expect, it } from "vitest";
import type { EntityType } from "@/domain/model";
import {
  accountFromUrl,
  betterType,
  derivedValues,
  draftData,
  draftErrors,
  draftKey,
  draftLabel,
  suggestType,
  type Values,
} from "./new-entity-draft";

const draft = (type: EntityType, text: string, values: Values = {}) => ({ type, text, values });
/** As the dialog does: what the text answers, under what the person typed. */
const account = (text: string, edited: Values = {}) => draft("account", text, { ...derivedValues("account", text), ...edited });

describe("accountFromUrl", () => {
  it("reads the platform and the handle of a profile page", () => {
    const url = "https://www.instagram.com/ana.dev/";
    expect(accountFromUrl(url)).toEqual({ platform: "instagram", handle: "ana.dev", url });
    expect(accountFromUrl("https://twitter.com/anadev")).toMatchObject({ platform: "x", handle: "anadev" });
    expect(accountFromUrl("https://m.facebook.com/ana.dev?ref=share")).toMatchObject({ platform: "facebook" });
    expect(accountFromUrl("github.com/anadev")).toMatchObject({ platform: "github", handle: "anadev" });
    expect(accountFromUrl("https://br.linkedin.com/in/jo%C3%A3o-silva")).toMatchObject({ handle: "joão-silva" });
    expect(accountFromUrl("https://www.reddit.com/u/anadev")).toMatchObject({ platform: "reddit", handle: "anadev" });
  });

  it("keeps the stable id of a page that shows it", () => {
    expect(accountFromUrl("https://steamcommunity.com/profiles/7656")).toMatchObject({ platform: "steam", platform_id: "7656" });
    expect(accountFromUrl("https://discord.com/users/42")).toMatchObject({ platform: "discord", platform_id: "42" });
    expect(accountFromUrl("https://x.com/i/user/12")).toMatchObject({ platform: "x", platform_id: "12" });
    expect(accountFromUrl("https://twitter.com/intent/user?user_id=12")).toMatchObject({ platform: "x", platform_id: "12" });
    expect(accountFromUrl("https://x.com/intent/user?screen_name=ana_dev")).toMatchObject({ platform: "x", handle: "ana_dev" });
    expect(accountFromUrl("https://www.facebook.com/profile.php?id=1000&sk=about")).toMatchObject({
      platform: "facebook",
      platform_id: "1000",
    });
    const channel = "UCabcdefghijklmnopqrstuv";
    expect(accountFromUrl(`https://youtube.com/channel/${channel}`)).toMatchObject({ platform: "youtube", platform_id: channel });
    expect(accountFromUrl("https://bsky.app/profile/did:plc:z72i7hdynmk6r22z27h6tvur")).toMatchObject({
      platform: "bluesky",
      platform_id: "did:plc:z72i7hdynmk6r22z27h6tvur",
    });
    expect(accountFromUrl("https://bsky.app/profile/ana.bsky.social")).toMatchObject({ handle: "ana.bsky.social" });
  });

  it("reads a Bluesky DID whose colons came encoded as an id, not a handle", () => {
    const found = accountFromUrl("https://bsky.app/profile/did%3Aplc%3Az72i7hdynmk6r22z27h6tvur");
    expect(found).toMatchObject({ platform: "bluesky", platform_id: "did:plc:z72i7hdynmk6r22z27h6tvur" });
    expect(found).not.toHaveProperty("handle");
    expect(accountFromUrl("https://bsky.app/profile/did%3aweb%3aana.example")).toMatchObject({
      platform_id: "did:web:ana.example",
    });
  });

  it("refuses an id the address does not carry whole", () => {
    expect(accountFromUrl("https://www.facebook.com/profile.php")).toBeNull();
    expect(accountFromUrl("https://www.facebook.com/profile.php?id=abc")).toBeNull();
    expect(accountFromUrl("https://x.com/intent/user?user_id=12x")).toBeNull();
    expect(accountFromUrl("https://youtube.com/channel/UCshort")).toBeNull();
  });

  it("names an account known only by its id after the id", () => {
    const d = account("https://discord.com/users/42");
    expect(draftLabel(d)).toBe("#42");
    expect(draftKey(d)).toBe("account:discord#42");
    expect(draftLabel(account("https://discord.com/users/42", { display_name: "Ana" }))).toBe("Ana");
  });

  it("ignores posts, pages of the site, other sites and broken text", () => {
    expect(accountFromUrl("https://www.instagram.com/p/Cxyz/")).toBeNull();
    expect(accountFromUrl("https://github.com/anadev/repo")).toBeNull();
    expect(accountFromUrl("https://x.com/home")).toBeNull();
    expect(accountFromUrl("https://help.instagram.com/123")).toBeNull();
    expect(accountFromUrl("https://notinstagram.com/anadev")).toBeNull();
    expect(accountFromUrl("ana dev")).toBeNull();
    expect(accountFromUrl("https://")).toBeNull();
    expect(accountFromUrl("https://www.youtube.com/@%E0%A4%A")).toMatchObject({ handle: "%E0%A4%A" });
  });
});

describe("suggestType", () => {
  it("tells selectors from names", () => {
    expect(suggestType("Ana Silva")).toBeNull();
    expect(suggestType("ana@example.com")).toBe("email");
    expect(suggestType("+55 11 99999-0000")).toBe("phone");
    expect(suggestType("example.com.br")).toBe("domain");
    expect(suggestType("https://example.com/a")).toBe("url");
    expect(suggestType(" @anadev ")).toBe("account");
    expect(suggestType("@ana@mastodon.social")).toBe("account");
    expect(suggestType("https://github.com/anadev")).toBe("account");
  });

  it("offers another type only when the text does not fit the chosen one", () => {
    expect(betterType("person", "ana@example.com")).toBe("email");
    expect(betterType("person", "Ana Silva")).toBeNull();
    expect(betterType("account", "ana.silva")).toBeNull();
    expect(betterType("account", "https://example.com/ana")).toBeNull();
    expect(betterType("account", "ana@example.com")).toBe("email");
    expect(betterType("image", "foto.jpg")).toBeNull();
    expect(betterType("url", "https://github.com/anadev")).toBe("account");
  });
});

describe("drafts", () => {
  it("fills the account from the text and keeps what the person changed", () => {
    expect(derivedValues("account", "@AnaDev")).toEqual({ handle: "AnaDev" });
    expect(derivedValues("account", "Ana Silva")).toEqual({ display_name: "Ana Silva" });
    expect(derivedValues("account", "https://example.com/ana")).toEqual({ url: "https://example.com/ana" });
    expect(derivedValues("person", "@AnaDev")).toEqual({});

    const d = account("https://github.com/AnaDev", { display_name: "Ana", handle: "@Ana-Dev" });
    expect(draftData(d)).toEqual({
      platform: "github",
      handle: "Ana-Dev",
      url: "https://github.com/AnaDev",
      display_name: "Ana",
    });
    expect(draftLabel(d)).toBe("@ana-dev");
    expect(draftKey(d)).toBe("account:github:ana-dev");
    expect(draftErrors(d)).toEqual({});
  });

  it("keeps accounts of different unlisted sites apart", () => {
    const on = (site: string) => draftKey(account("@ana", { platform: "other", site }));
    expect(on("Koo")).toBe("account:koo:ana");
    expect(on("Gab")).not.toBe(on("Koo"));
    expect(on("")).toBeNull();
    expect(draftErrors(account("@ana", { platform: "other" }))).toHaveProperty("site");
  });

  it("asks an account for the platform and for something that identifies it", () => {
    expect(Object.keys(draftErrors(account("@ana")))).toEqual(["platform"]);
    expect(Object.keys(draftErrors(account("https://example.com/a", { platform: "x" })))).toEqual(["handle"]);
    expect(Object.keys(draftErrors(account("@ana", { platform: "x", url: "not a url" })))).toEqual(["url"]);
  });

  it("checks each selector and gives the key used to find it", () => {
    expect(draftKey(draft("email", " Ana@Example.com "))).toBe("email:ana@example.com");
    expect(draftErrors(draft("email", "ana"))).toHaveProperty("text");
    expect(draftErrors(draft("phone", "123"))).toHaveProperty("text");
    expect(draftErrors(draft("domain", "ana silva"))).toHaveProperty("text");
    expect(draftErrors(draft("domain", "https://www.exemplo.com.br/a"))).toEqual({});
    expect(draftErrors(draft("domain", "ações.com.br"))).toEqual({});
    expect(draftErrors(draft("url", "javascript:alert(1)"))).toHaveProperty("text");
    expect(draftErrors(draft("url", "ftp://example.com"))).toHaveProperty("text");
    expect(draftErrors(draft("url", "example.com/a"))).toEqual({});
    expect(draftErrors(draft("person", "  "))).toHaveProperty("text");
    expect(draftKey(draft("person", "Ana Silva"))).toBeNull();
  });

  it("reads coordinates, dates and the evidence of files", () => {
    expect(draftData(draft("location", "Praça", { lat: "-23,55", lon: "-46.63" }))).toEqual({ lat: -23.55, lon: -46.63 });
    expect(draftErrors(draft("location", "Praça", { lat: "-23,55" }))).toHaveProperty("lon");
    expect(draftErrors(draft("location", "Praça", { lat: "91", lon: "0" }))).toHaveProperty("lat");
    expect(draftErrors(draft("location", "Praça"))).toEqual({});
    expect(draftData(draft("event", "Feira", { date: "03/2019" }))).toEqual({ date: "2019-03" });
    expect(draftErrors(draft("event", "Feira", { date: "ontem" }))).toHaveProperty("date");
    expect(draftData(draft("image", "foto.jpg", { evidence_id: "ev1" }))).toEqual({ evidence_id: "ev1" });
  });

  it("drops the fields of a type that is no longer chosen", () => {
    expect(draftData(draft("person", "Ana", { handle: "ana", lat: "1", evidence_id: "ev1" }))).toEqual({});
  });
});
