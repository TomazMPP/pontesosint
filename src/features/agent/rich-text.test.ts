import { describe, expect, it } from "vitest";
import { parseText, webUrl } from "./rich-text";

const text = (value: string) => ({ type: "text", text: value });

describe("parseText", () => {
  it("reads paragraphs, headings and lists", () => {
    expect(parseText("# Achados\n\nUma linha\noutra linha\n\n- a\n- b\n\n2. c")).toEqual([
      { type: "heading", content: [text("Achados")] },
      { type: "paragraph", content: [text("Uma linha\noutra linha")] },
      { type: "list", ordered: false, start: 1, items: [[text("a")], [text("b")]] },
      { type: "list", ordered: true, start: 2, items: [[text("c")]] },
    ]);
  });

  it("keeps code as it is, even before the fence closes", () => {
    expect(parseText("```json\n{ **a** }\n\n- b\n```\nfim")).toEqual([
      { type: "code", text: "{ **a** }\n\n- b" },
      { type: "paragraph", content: [text("fim")] },
    ]);
    expect(parseText("```\nx")).toEqual([{ type: "code", text: "x" }]);
  });

  it("reads strong text and inline code", () => {
    expect(parseText("Veja **isto** e `kb_search`.")).toEqual([
      {
        type: "paragraph",
        content: [text("Veja "), { type: "strong", text: "isto" }, text(" e "), { type: "code", text: "kb_search" }, text(".")],
      },
    ]);
  });

  it("leaves HTML as text", () => {
    expect(parseText("<img src=x onerror=alert(1)>")).toEqual([
      { type: "paragraph", content: [text("<img src=x onerror=alert(1)>")] },
    ]);
  });

  it("shows the address of a link, whatever its label says", () => {
    expect(parseText("[banco.com.br](https://golpe.example/x?a=1).")[0]).toEqual({
      type: "paragraph",
      content: [
        text("[banco.com.br]("),
        { type: "link", href: "https://golpe.example/x?a=1", text: "golpe.example/x?a=1" },
        text(")."),
      ],
    });
  });

  it("never links an address that hides its domain", () => {
    expect(parseText("https://banco.com.br@golpe.example/")).toEqual([
      { type: "paragraph", content: [text("https://banco.com.br@golpe.example/")] },
    ]);
  });
});

describe("webUrl", () => {
  it("takes only http and https, with the domain in punycode", () => {
    expect(webUrl("https://exämple.com/a")).toBe("https://xn--exmple-cua.com/a");
    expect(webUrl("javascript:alert(1)")).toBeNull();
    expect(webUrl("file:///c:/x")).toBeNull();
    expect(webUrl("https://a:b@c.example")).toBeNull();
    expect(webUrl("nada")).toBeNull();
  });
});
