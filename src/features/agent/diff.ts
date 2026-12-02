/** Before and after of a request, label by label, as the approval card shows it. */
import { visible } from "@/agent/visible";

export interface DiffRow {
  label: string;
  before: string | null;
  after: string | null;
  changed: boolean;
}

export function diffRows(before: unknown, after: unknown): DiffRow[] {
  const old = fields(before);
  const next = fields(after);
  return [...new Set([...old.keys(), ...next.keys()])].map((label) => {
    const [a, b] = [old.get(label) ?? null, next.get(label) ?? null];
    return { label, before: a, after: b, changed: a !== b };
  });
}

function fields(value: unknown): Map<string, string> {
  if (value === null || typeof value !== "object") return new Map();
  const text = (v: unknown) => visible(typeof v === "string" ? v : JSON.stringify(v));
  return new Map(Object.entries(value).map(([label, v]) => [label, text(v)]));
}
