import { isTauri } from "@tauri-apps/api/core";
import { visible } from "@/agent/visible";
import { ipc } from "./ipc";

/**
 * Asks before something destructive. In the app this is the native dialog,
 * which page content cannot imitate; the dev browser preview uses its own.
 */
export async function confirmAction(title: string, message: string, confirmLabel = "Confirmar"): Promise<boolean> {
  if (isTauri()) return ipc.confirm(title, message, confirmLabel);
  return import.meta.env.DEV ? window.confirm(`${title}\n\n${message}`) : false;
}

/** Most characters a confirmation quotes of one value that came from outside. */
export const QUOTE_MAX = 400;

/** A marker `visible` writes, or one code point. */
const UNIT = /\[U\+[0-9A-F]{4,6}\]|[\s\S]/gu;

/** Characters a unit takes in the dialog: a marker is ASCII, anything else is one code point. */
const size = (unit: string) => (unit.length > 2 ? unit.length : 1);

/**
 * One value that may have come from outside (an evidence title, a name, a
 * statement the agent proposed) as a confirmation quotes it: what no one
 * would see written out as `[U+202E]`, as the native dialog does, on one
 * line so it cannot pose as a line of ours, and cut to `max` characters with
 * "…" so the words around it always fit. A cut never splits a marker.
 */
export function quote(text: string, max = QUOTE_MAX): string {
  const units = visible(text).replace(/\s+/g, " ").trim().match(UNIT) ?? [];
  if (units.reduce((sum, unit) => sum + size(unit), 0) <= max) return units.join("");
  let kept = "";
  let used = 1; // the ellipsis
  for (const unit of units) {
    used += size(unit);
    if (used > max) break;
    kept += unit;
  }
  return `${kept.trimEnd()}…`;
}
