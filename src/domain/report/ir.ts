/**
 * The resolved report: every value the report shows, ready to print. The three
 * exporters (Markdown, HTML and the Typst template) read only this. Mirrored by
 * the types in src-tauri/src/reports.rs.
 */
import type { Status } from "@/domain/model";
import type { SectionKey, Tlp } from "./doc";

export type TextMark = "bold" | "italic" | "strike" | "underline" | "code";

export type IRInline =
  | { type: "text"; text: string; marks: TextMark[]; href: string | null }
  | { type: "break" }
  /** `first` marks the citation that carries the footnote. */
  | { type: "ref"; n: number; first: boolean; locator: string | null }
  | { type: "status"; status: Status };

export interface IRTable {
  type: "table";
  headers: string[];
  /** Relative column widths. */
  widths: number[];
  rows: IRInline[][][];
}

export type IRBlock =
  | { type: "paragraph"; inlines: IRInline[] }
  | { type: "heading"; level: number; inlines: IRInline[] }
  | { type: "list"; ordered: boolean; start: number; items: IRBlock[][] }
  | { type: "quote"; blocks: IRBlock[] }
  | { type: "code"; text: string }
  | { type: "rule" }
  | { type: "judgment"; lead: string; inlines: IRInline[]; confidence: string; basis: IRInline[] }
  | { type: "image"; sha256: string; alt: string; caption: string }
  | IRTable;

export interface IRSection {
  key: SectionKey;
  /** 1 to 10; `null` for the cover and the scope. */
  number: number | null;
  title: string;
  blocks: IRBlock[];
}

export interface IRSource {
  n: number;
  evidenceId: string;
  title: string;
  /** Footnote of the first citation. */
  footnote: string;
  fields: { label: string; value: IRInline[] }[];
}

export interface IRAttribution {
  title: string;
  lines: string[];
}

export interface ReportIR {
  schemaVersion: 1;
  reportId: string;
  title: string;
  investigation: string;
  /** 0 is the draft. */
  version: number;
  draft: boolean;
  /** When this content was resolved (ISO-8601 UTC). */
  date: string;
  authorLabel: string | null;
  tlp: Tlp | null;
  sections: IRSection[];
  sources: IRSource[];
  attributions: IRAttribution[];
}

/** Control characters, and the ones that reorder the text around them. */
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

export function cleanText(text: string): string {
  return text.replace(UNSAFE, "");
}

export function plain(text: string, marks: TextMark[] = []): IRInline {
  return { type: "text", text: cleanText(text), marks, href: null };
}

/** The lines under the title. */
export function coverFields(ir: ReportIR): { label: string; value: string }[] {
  return [
    { label: "Investigação", value: ir.investigation },
    { label: "Relatório", value: ir.reportId },
    { label: "Versão", value: ir.draft ? "rascunho" : String(ir.version) },
    { label: "Data", value: formatMoment(ir.date) },
    ...(ir.authorLabel ? [{ label: "Autoria", value: ir.authorLabel }] : []),
    ...(ir.tlp ? [{ label: "Marcação", value: ir.tlp }] : []),
  ];
}

/** Name of the exported file, without the extension. */
export function exportName(ir: ReportIR): string {
  const title = ir.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "relatorio";
  return ir.draft ? `RASCUNHO-${title}` : `${title}-v${ir.version}`;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;

/** Dates in UTC and independent of the machine, so a snapshot always prints the same. */
export function formatMoment(value: string): string {
  const day = DAY.exec(value);
  if (day) return `${day[3]}/${day[2]}/${day[1]}`;
  const month = MONTH.exec(value);
  if (month) return `${month[2]}/${month[1]}`;
  const time = value.includes("T") ? new Date(value) : null;
  if (!time || Number.isNaN(time.getTime())) return value;
  const iso = time.toISOString();
  return `${formatMoment(iso.slice(0, 10))} ${iso.slice(11, 16)} UTC`;
}
