/**
 * Dates of statements may be partial ("1990", "2019-03"). They are handled as
 * text: going through `Date` would move a bare day to the one before in
 * Brazilian time zones.
 */
import { formatDate } from "@/lib/utils";

const ISO_PARTIAL = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

function checked(year: string, month?: string, day?: string): string | null {
  if (!month) return year;
  const m = Number(month);
  if (m < 1 || m > 12) return null;
  if (!day) return `${year}-${month.padStart(2, "0")}`;
  const d = Number(day);
  if (d < 1 || d > new Date(Date.UTC(Number(year), m, 0)).getUTCDate()) return null;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Reads AAAA, AAAA-MM, AAAA-MM-DD, MM/AAAA or DD/MM/AAAA. Null when it is none of them. */
export function parseDateInput(text: string): string | null {
  const t = text.trim();
  const iso = ISO_PARTIAL.exec(t);
  if (iso) return checked(iso[1], iso[2], iso[3]);
  const br = /^(?:(\d{1,2})\/)?(\d{1,2})\/(\d{4})$/.exec(t);
  return br ? checked(br[3], br[2], br[1]) : null;
}

/** The local calendar day of a timestamp, or the partial date itself. Null when unreadable. */
export function calendarDate(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!value.includes("T")) return parseDateInput(value);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "1990", "03/2019" or "14/03/2019". Text that is not a date is returned as it is. */
export function formatPartial(value: string): string {
  if (value.includes("T")) return formatDate(value);
  const m = ISO_PARTIAL.exec(value);
  return m ? [m[3], m[2], m[1]].filter(Boolean).join("/") : value;
}

/** Validity of a statement in words; empty when it has none. */
export function formatPeriod(from: string | null, to: string | null): string {
  if (from && to) return from === to ? formatPartial(from) : `${formatPartial(from)} a ${formatPartial(to)}`;
  if (from) return `desde ${formatPartial(from)}`;
  return to ? `até ${formatPartial(to)}` : "";
}
