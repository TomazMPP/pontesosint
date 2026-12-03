/** Pure rules of the evidence screens: what can be previewed, how values read, where a citation leads. */
import { entityName, propLabel, relationLabel, type EvidenceKind } from "@/domain/model";
import { normalizeText } from "@/domain/normalize";
import type { CitationUse, EvidenceView } from "@/repo/evidence";
import { entityHref, investigationHref } from "@/app/links";
import { attributeText } from "@/features/entities/profile/statement";

// --------------------------------------------------------------------- viewer

/** Largest text blob the viewer reads, and how much of it goes on screen. */
export const MAX_TEXT_BYTES = 5 * 1024 * 1024;
export const MAX_TEXT_CHARS = 200_000;
export const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
/** Text files up to this size are also indexed for search. */
export const MAX_INDEX_BYTES = 1024 * 1024;

const IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);
/** Markup is text here too: HTML and SVG are shown as source, never rendered. */
const TEXTS = new Set([
  "application/json",
  "application/ld+json",
  "application/xml",
  "application/xhtml+xml",
  "application/x-ndjson",
  "image/svg+xml",
  "message/rfc822",
  "multipart/related",
]);

export type ViewerKind = "text" | "image" | "none";

export function viewerKind(mime: string | null): ViewerKind {
  const type = (mime ?? "").split(";")[0].trim().toLowerCase();
  if (IMAGES.has(type)) return "image";
  return type.startsWith("text/") || TEXTS.has(type) ? "text" : "none";
}

/** A blob too big to open on screen; it can still be exported. */
export function tooLarge(kind: ViewerKind, size: number | null): boolean {
  if (size == null) return false;
  return (kind === "text" && size > MAX_TEXT_BYTES) || (kind === "image" && size > MAX_IMAGE_BYTES);
}

export function capText(text: string): { text: string; capped: boolean } {
  return text.length > MAX_TEXT_CHARS
    ? { text: text.slice(0, MAX_TEXT_CHARS), capped: true }
    : { text, capped: false };
}

const VAULT_MESSAGES: [string, string][] = [
  ["integrity check", "O arquivo no cofre não confere com o hash registrado."],
  ["not found in vault", "O arquivo não está no cofre deste computador."],
  ["200 MB limit", "O arquivo passa do limite de 200 MB do cofre."],
  ["not a regular file", "Escolha um arquivo comum, não uma pasta ou atalho."],
];

/** The vault answers in English; this is what the person reads. */
export function vaultMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return VAULT_MESSAGES.find(([part]) => text.includes(part))?.[1] ?? text;
}

const EXTENSIONS = new Map<string, string>([
  ["text/html", "html"],
  ["application/xhtml+xml", "html"],
  ["text/plain", "txt"],
  ["text/markdown", "md"],
  ["text/csv", "csv"],
  ["image/svg+xml", "svg"],
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/bmp", "bmp"],
  ["image/tiff", "tif"],
  ["image/heic", "heic"],
  ["application/pdf", "pdf"],
  ["multipart/related", "mhtml"],
  ["message/rfc822", "eml"],
  ["application/warc", "warc"],
  ["application/msword", "doc"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["audio/mpeg", "mp3"],
  ["application/zip", "zip"],
  ["application/json", "json"],
  ["application/xml", "xml"],
  ["text/xml", "xml"],
]);

/** A mime type without its parameters, in lowercase. */
function essence(mime: string | null): string {
  return (mime ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * The extension for what a mime type says the bytes are; `bin` when none fits. Markup gets its own,
 * a script never does: other text is `txt`. Mirrors `extension_for` in src-tauri/src/vault.rs.
 */
export function extensionFor(mime: string | null): string {
  const type = essence(mime);
  const known = EXTENSIONS.get(type);
  if (known) return known;
  if (type.endsWith("+json")) return "json";
  if (type.endsWith("+xml")) return "xml";
  return type.startsWith("text/") ? "txt" : "bin";
}

const ACTIVE = new Set(["text/html", "application/xml", "text/xml", "multipart/related", "message/rfc822"]);

/**
 * Whether a browser, Windows or a mail program runs scripts or loads from the network when it opens
 * bytes of this type: a page, a drawing (SVG), XML (a stylesheet can make it a page), a saved page
 * (MHTML) or an e-mail. Mirrors `active` in src-tauri/src/save.rs.
 */
export function isActive(mime: string | null): boolean {
  const type = essence(mime);
  return ACTIVE.has(type) || type.endsWith("+xml");
}

/**
 * The extension a file is exported with when nobody vouches for its name: the one that fits its
 * mime, but `txt` for active content, so it opens as text and runs nothing. Mirrors
 * `export_extension` in src-tauri/src/save.rs.
 */
export function exportExtension(mime: string | null): string {
  return isActive(mime) ? "txt" : extensionFor(mime);
}

/**
 * The name an exported file is offered under. A file that came with a name keeps it; anything
 * else is named after its title, which may come from a page, a URL or a username, so the
 * extension comes from the mime and never from the title. The app checks the name again.
 */
export function exportName(e: { filename: string | null; title: string; mime: string | null }): string {
  if (e.filename) return e.filename;
  return `${e.title}.${exportExtension(e.mime)}`;
}

// ----------------------------------------------------------------------- form

/** Message for a URL that is not http(s), or `null`. An empty value is fine. */
export function urlError(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value) && URL.canParse(value)) return null;
  return "Use uma URL que comece com http:// ou https://";
}

export function guessKind(mime: string | null): EvidenceKind {
  const type = mime ?? "";
  if (type === "text/html" || type === "application/xhtml+xml" || type === "multipart/related") return "webpage";
  if (type.startsWith("image/") && type !== "image/svg+xml") return "image";
  if (type === "application/json") return "api_response";
  if (type === "text/plain" || type === "text/markdown") return "text";
  return type === "application/octet-stream" || !type ? "other" : "document";
}

export function titleFromFilename(filename: string): string {
  return filename.replace(/\.[^.]+$/, "") || filename;
}

// ---------------------------------------------------------------------- lists

export function matchesQuery(e: EvidenceView, query: string): boolean {
  const q = normalizeText(query);
  if (!q) return true;
  const fields = [e.title, e.url, e.final_url, e.source_name, e.tool, e.filename, e.sha256, e.description];
  return normalizeText(fields.filter(Boolean).join(" ")).includes(q);
}

export interface CitedTarget {
  label: string;
  /** Where the owner lives; `null` when the target is gone or has no page. */
  href: string | null;
}

/** An entity by its on-screen name: an account says its platform. Other owners keep their label. */
function named(label: string | null, type: string | null | undefined, platform: string | null | undefined): string {
  if (label == null) return "";
  return type ? entityName({ type, label, data: { platform } }) : label;
}

/** The sentence and the link for one place where an evidence is cited. */
export function citedTarget(use: CitationUse): CitedTarget {
  if (use.target_label == null) return { label: "Registro removido", href: null };
  const owner = use.owner_id;
  const ownerName = named(use.owner_label, use.owner_type, use.owner_platform);
  const otherName = named(use.other_label, use.other_type, use.other_platform);
  switch (use.target_type) {
    case "attribute":
      return {
        label: `${ownerName} · ${propLabel(use.prop ?? "")}: ${attributeText({ prop: use.prop ?? "", value: use.target_label })}`,
        href: owner && entityHref(owner),
      };
    case "relation":
      return {
        label: `${ownerName} ${relationLabel(use.prop ?? "")} ${otherName}`,
        href: owner && entityHref(owner),
      };
    case "note":
      return {
        label: use.target_label,
        href: owner && `${investigationHref(owner)}?tab=notes&note=${encodeURIComponent(use.target_id)}`,
      };
    case "match":
      return { label: `${ownerName} e ${otherName}`, href: owner && entityHref(owner) };
    default:
      return { label: named(use.target_label, use.owner_type, use.owner_platform), href: owner && entityHref(owner) };
  }
}
