/**
 * Global keyboard shortcuts: Ctrl/⌘+K palette, Ctrl/⌘+B sidebar,
 * Ctrl/⌘+J agent, Ctrl/⌘+I details, and "g <key>" chords for navigation.
 * Chords are ignored while typing in a field. In formatted text, K, B and I
 * are link, bold and italic.
 */
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { useUi } from "@/app/store";
import { NAV, NAV_FOOTER } from "./nav";

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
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
      if (mod && !e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if ("kbi".includes(k) && (e.target as HTMLElement | null)?.isContentEditable) return;
        if (k === "k") {
          e.preventDefault();
          ui.setPaletteOpen(!ui.paletteOpen);
          return;
        }
        if (k === "b") {
          e.preventDefault();
          ui.toggleSidebar();
          return;
        }
        if (k === "j") {
          e.preventDefault();
          ui.toggleRightPanel("agent");
          return;
        }
        if (k === "i") {
          e.preventDefault();
          ui.toggleRightPanel("inspector");
          return;
        }
      }
      if (mod || e.altKey || isTyping(e.target) || ui.paletteOpen) return;
      if (e.key === "g") {
        pendingG = e.timeStamp;
        return;
      }
      if (pendingG && e.timeStamp - pendingG < 1200) {
        pendingG = 0;
        const to = CHORDS.get(e.key.toLowerCase());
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
