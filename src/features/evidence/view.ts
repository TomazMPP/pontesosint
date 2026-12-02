/** Pure rules of the evidence screens: what can be previewed, how values read, where a citation leads. */
import { propLabel, relationLabel, type EvidenceKind } from "@/domain/model";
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

export function exportName(e: { filename: string | null; title: string; mime: string | null }): string {
  if (e.filename) return e.filename;
  return viewerKind(e.mime) === "text" ? `${e.title}.txt` : e.title;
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

/** The sentence and the link for one place where an evidence is cited. */
export function citedTarget(use: CitationUse): CitedTarget {
  if (use.target_label == null) return { label: "Registro removido", href: null };
  const owner = use.owner_id;
  switch (use.target_type) {
    case "attribute":
      return {
        label: `${use.owner_label} · ${propLabel(use.prop ?? "")}: ${attributeText({ prop: use.prop ?? "", value: use.target_label })}`,
        href: owner && entityHref(owner),
      };
    case "relation":
      return {
        label: `${use.owner_label} ${relationLabel(use.prop ?? "")} ${use.other_label}`,
        href: owner && entityHref(owner),
      };
    case "note":
      return {
        label: use.target_label,
        href: owner && `${investigationHref(owner)}?tab=notes&note=${encodeURIComponent(use.target_id)}`,
      };
    case "match":
      return { label: `${use.target_label} e ${use.other_label}`, href: owner && entityHref(owner) };
    default:
      return { label: use.target_label, href: owner && entityHref(owner) };
  }
}
