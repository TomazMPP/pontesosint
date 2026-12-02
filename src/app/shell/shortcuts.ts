/**
 * Global keyboard shortcuts: Ctrl/⌘+K palette, Ctrl/⌘+B sidebar,
 * Ctrl/⌘+J agent, Ctrl/⌘+I details, and "g <key>" chords for navigation.
 * Chords are ignored while typing in a field. Text editors and the canvas keep
 * their own keys: there only Ctrl/⌘+J still works.
 */
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { useUi } from "@/app/store";
import { NAV, NAV_FOOTER } from "./nav";

/** What has the focus, as far as shortcuts care. */
interface Focused {
  tagName: string;
  isContentEditable?: boolean;
  closest(selector: string): unknown;
}

/** Whether a global shortcut may fire with the focus on `el`. */
export function mayFire(key: string, withMod: boolean, el: Focused | null): boolean {
  if (withMod && key === "j") return true;
  if (!el) return true;
  if (el.isContentEditable || el.closest(".react-flow")) return false;
  return withMod || !["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

const CHORDS = new Map(
  [...NAV, ...NAV_FOOTER].filter((n) => n.chord).map((n) => [n.chord!.split(" ")[1]!, n.to] as const),
);

export function useGlobalShortcuts() {
  const navigate = useNavigate();
  useEffect(() => {
    let pendingG = 0;
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      // Edges of the canvas are SVG elements, so not only HTMLElement.
      const focused = e.target instanceof Element ? e.target : null;
      if (!mayFire(key, mod, focused)) return;
      if (mod && !e.shiftKey && !e.altKey) {
        if (key === "k") {
          e.preventDefault();
          ui.setPaletteOpen(!ui.paletteOpen);
          return;
        }
        if (key === "b") {
          e.preventDefault();
          ui.toggleSidebar();
          return;
        }
        if (key === "j") {
          e.preventDefault();
          ui.toggleRightPanel("agent");
          return;
        }
        if (key === "i") {
          e.preventDefault();
          ui.toggleRightPanel("inspector");
          return;
        }
      }
      if (mod || e.altKey || ui.paletteOpen) return;
      if (e.key === "g") {
        pendingG = e.timeStamp;
        return;
      }
      if (pendingG && e.timeStamp - pendingG < 1200) {
        pendingG = 0;
        const to = CHORDS.get(key);
        if (to) {
          e.preventDefault();
          navigate(to);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);
}
