import { describe, expect, it } from "vitest";
import type { CitationUse, EvidenceView } from "@/repo/evidence";
import {
  capText,
  citedTarget,
  exportExtension,
  exportName,
  extensionFor,
  guessKind,
  matchesQuery,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  MAX_TEXT_CHARS,
  titleFromFilename,
  tooLarge,
  urlError,
  vaultMessage,
  viewerKind,
} from "./view";

describe("viewerKind", () => {
  it("shows raster images", () => {
    for (const mime of ["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]) {
      expect(viewerKind(mime)).toBe("image");
    }
  });

  it("shows markup as text, never as an image or a page", () => {
    for (const mime of ["text/html", "TEXT/HTML; charset=utf-8", "image/svg+xml", "application/xhtml+xml", "multipart/related"]) {
      expect(viewerKind(mime)).toBe("text");
    }
  });

  it("shows nothing for what it does not know", () => {
    for (const mime of ["application/pdf", "application/octet-stream", "image/tiff", "video/mp4", "", null]) {
      expect(viewerKind(mime)).toBe("none");
    }
  });
});

describe("size limits", () => {
  it("refuses big blobs and cuts long text", () => {
    expect(tooLarge("text", MAX_TEXT_BYTES + 1)).toBe(true);
    expect(tooLarge("image", MAX_TEXT_BYTES + 1)).toBe(false);
    expect(tooLarge("image", MAX_IMAGE_BYTES + 1)).toBe(true);
    expect(tooLarge("text", null)).toBe(false);
    expect(capText("abc")).toEqual({ text: "abc", capped: false });
    const long = capText("x".repeat(MAX_TEXT_CHARS + 5));
    expect(long.capped).toBe(true);
    expect(long.text).toHaveLength(MAX_TEXT_CHARS);
  });
});

describe("urlError", () => {
  it("accepts http, https and nothing at all", () => {
    for (const url of ["", "  ", "https://example.com/a?b=1", "HTTP://example.com"]) expect(urlError(url)).toBeNull();
  });

  it("refuses other schemes and loose text", () => {
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "example.com", "https://", "https:x"]) {
      expect(urlError(url)).not.toBeNull();
    }
  });
});

describe("defaults from a file", () => {
  it("guesses the kind and the title", () => {
    expect(guessKind("text/html")).toBe("webpage");
    expect(guessKind("image/png")).toBe("image");
    expect(guessKind("application/json")).toBe("api_response");
    expect(guessKind("text/plain")).toBe("text");
    expect(guessKind("application/pdf")).toBe("document");
    expect(guessKind("application/octet-stream")).toBe("other");
    expect(titleFromFilename("perfil.v2.html")).toBe("perfil.v2");
    expect(titleFromFilename(".env")).toBe(".env");
  });

  it("names the exported file", () => {
    expect(exportName({ filename: "a.pdf", title: "A", mime: "application/pdf" })).toBe("a.pdf");
    expect(exportName({ filename: "pagina.html", title: "A", mime: "text/html" })).toBe("pagina.html");
    expect(exportName({ filename: null, title: "Recado", mime: "text/plain" })).toBe("Recado.txt");
    expect(exportName({ filename: null, title: "Recado", mime: null })).toBe("Recado.bin");
  });

  it("offers a captured page, drawing or XML as text, so opening it runs nothing", () => {
    const named = (title: string, mime: string | null) => exportName({ filename: null, title, mime });
    expect(named("Perfil", "text/html; charset=utf-8")).toBe("Perfil.txt");
    expect(named("Perfil", "application/xhtml+xml")).toBe("Perfil.txt");
    expect(named("logo", "image/svg+xml")).toBe("logo.txt");
    expect(named("feed", "application/rss+xml")).toBe("feed.txt");
    expect(named("pagina salva", "multipart/related")).toBe("pagina salva.txt");
    expect(named("recado", "message/rfc822")).toBe("recado.txt");
  });

  it("takes the extension of a title-named file from its mime, never from the title", () => {
    const named = (title: string, mime: string | null) => exportName({ filename: null, title, mime });
    expect(named("fatura.hta", "text/html")).toBe("fatura.hta.txt");
    expect(named("https://evil.example/fatura.scr", "application/octet-stream")).toBe(
      "https://evil.example/fatura.scr.bin",
    );
    expect(named("https://evil.example/foto.exe", "image/png")).toBe("https://evil.example/foto.exe.png");
    expect(named("instagram: ana.lnk", "image/jpeg")).toBe("instagram: ana.lnk.jpg");
    expect(named("Perfil", "application/json")).toBe("Perfil.json");
    expect(named("Arquivo", "application/pdf")).toBe("Arquivo.pdf");
    expect(named("a.hta.", null)).toBe("a.hta..bin");
  });
});

describe("extensionFor", () => {
  it("gives the extension that fits a mime type, and a script none", () => {
    const cases: [string | null, string][] = [
      ["text/html", "html"],
      ["Text/HTML; charset=utf-8", "html"],
      ["application/xhtml+xml", "html"],
      ["text/plain", "txt"],
      ["text/javascript", "txt"],
      ["application/javascript", "bin"],
      ["application/x-msdownload", "bin"],
      ["application/hta", "bin"],
      ["application/json", "json"],
      ["application/ld+json", "json"],
      ["application/rss+xml", "xml"],
      ["image/svg+xml", "svg"],
      ["image/jpeg", "jpg"],
      ["image/png", "png"],
      ["application/pdf", "pdf"],
      ["multipart/related", "mhtml"],
      ["application/octet-stream", "bin"],
      ["constructor", "bin"],
      ["", "bin"],
      [null, "bin"],
    ];
    for (const [mime, ext] of cases) expect(extensionFor(mime), String(mime)).toBe(ext);
  });
});

describe("exportExtension", () => {
  // The same table as EXPORT_EXTENSIONS in src-tauri/src/save.rs: change both together.
  const EXPORT_EXTENSIONS: [string, string][] = [
    ["text/html", "txt"],
    ["Text/HTML; charset=utf-8", "txt"],
    ["application/xhtml+xml", "txt"],
    ["image/svg+xml", "txt"],
    ["application/xml", "txt"],
    ["text/xml", "txt"],
    ["application/rss+xml", "txt"],
    ["application/atom+xml", "txt"],
    ["application/xslt+xml", "txt"],
    ["application/vnd.ms-excel.sheet+xml", "txt"],
    ["multipart/related", "txt"],
    ["message/rfc822", "txt"],
    ["text/plain", "txt"],
    ["text/javascript", "txt"],
    ["text/x-component", "txt"],
    ["text/markdown", "md"],
    ["text/csv", "csv"],
    ["application/json", "json"],
    ["application/ld+json", "json"],
    ["image/png", "png"],
    ["image/jpeg", "jpg"],
    ["application/pdf", "pdf"],
    ["application/msword", "doc"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
    ["application/zip", "zip"],
    ["video/mp4", "mp4"],
    ["application/javascript", "bin"],
    ["application/x-msdownload", "bin"],
    ["application/hta", "bin"],
    ["application/octet-stream", "bin"],
    ["", "bin"],
  ];

  it("gives active content the text extension and anything else the one that fits", () => {
    for (const [mime, ext] of EXPORT_EXTENSIONS) expect(exportExtension(mime), mime).toBe(ext);
    expect(exportExtension(null)).toBe("bin");
    expect(exportExtension("constructor")).toBe("bin");
  });
});

describe("vaultMessage", () => {
  it("speaks Portuguese about the vault and passes the rest through", () => {
    expect(vaultMessage("artifact failed integrity check")).toContain("não confere");
    expect(vaultMessage(new Error("artifact not found in vault"))).toContain("não está no cofre");
    expect(vaultMessage(new Error("Disponível apenas no app desktop."))).toBe("Disponível apenas no app desktop.");
  });
});

describe("matchesQuery", () => {
  const ev = { title: "Perfil público", url: "https://example.com/ana", sha256: "ab12".padEnd(64, "0"), tool: null } as EvidenceView;
  it("looks at title, URL and hash, ignoring accents", () => {
    for (const q of ["", "publico", "EXAMPLE.com", "ab12"]) expect(matchesQuery(ev, q)).toBe(true);
    expect(matchesQuery(ev, "ausente")).toBe(false);
  });
});

describe("citedTarget", () => {
  const use = (patch: Partial<CitationUse>) =>
    ({
      target_id: "t1",
      prop: null,
      owner_id: "o1",
      owner_label: "Ana",
      other_label: null,
      target_label: "Curitiba",
      ...patch,
    }) as CitationUse;

  it("reads as a sentence and links to the owner", () => {
    expect(citedTarget(use({ target_type: "attribute", prop: "location" }))).toEqual({
      label: expect.stringMatching(/^Ana · .+: Curitiba$/),
      href: "/entity/o1",
    });
    expect(citedTarget(use({ target_type: "relation", prop: "knows", other_label: "Bia" })).label).toMatch(/^Ana .+ Bia$/);
    expect(citedTarget(use({ target_type: "note", target_label: "Nota" })).href).toBe("/investigations/o1?tab=notes&note=t1");
    expect(citedTarget(use({ target_type: "match", target_label: "Ana", other_label: "Bia" })).label).toBe("Ana e Bia");
  });

  it("names an account with its platform", () => {
    const gh = { owner_label: "@ana", owner_type: "account", owner_platform: "github" } as const;
    const rd = { other_label: "@ana", other_type: "account", other_platform: "reddit" } as const;
    const label = (patch: Partial<CitationUse>) => citedTarget(use(patch)).label;
    expect(label({ target_type: "entity", target_label: "@ana", ...gh })).toBe("@ana (GitHub)");
    expect(label({ target_type: "match", target_label: "@ana", ...gh, ...rd })).toBe("@ana (GitHub) e @ana (Reddit)");
    expect(label({ target_type: "relation", prop: "owns_account", ...rd })).toBe("Ana possui a conta @ana (Reddit)");
    expect(label({ target_type: "attribute", prop: "display_name", target_label: "Ana", ...gh })).toMatch(
      /^@ana \(GitHub\) · .+: Ana$/,
    );
  });

  it("has no link when the target is gone or has no investigation", () => {
    expect(citedTarget(use({ target_type: "attribute", target_label: null }))).toEqual({
      label: "Registro removido",
      href: null,
    });
    expect(citedTarget(use({ target_type: "note", owner_id: null })).href).toBeNull();
  });
});
