/**
 * UI state that is not data: active investigation, selection, panels, theme.
 * Persisted per device in localStorage (a convenience; never required).
 */
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

export type SelectionKind = "entity" | "evidence" | "note" | "relation" | "attribute" | "investigation";
export interface Selection {
  kind: SelectionKind;
  id: string;
}

export type RightPanel = "inspector" | "agent";
export type Theme = "dark" | "light";

interface UiState {
  investigationId: string | null;
  setInvestigation: (id: string | null) => void;

  selection: Selection | null;
  select: (sel: Selection | null) => void;

  rightPanel: RightPanel | null;
  setRightPanel: (p: RightPanel | null) => void;
  toggleRightPanel: (p: RightPanel) => void;

  sidebarCollapsed: boolean;
  toggleSidebar: () => void;

  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;

  theme: Theme;
  setTheme: (t: Theme) => void;
}

const safeStorage: StateStorage = {
  getItem: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage unavailable: state just won't persist */
    }
  },
  removeItem: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

export function applyTheme(t: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", t === "dark");
  root.style.colorScheme = t;
}

export const useUi = create<UiState>()(
  persist(
    (set, get) => ({
      investigationId: null,
      setInvestigation: (id) => set({ investigationId: id }),

      selection: null,
      select: (selection) => set(selection ? { selection, rightPanel: get().rightPanel ?? "inspector" } : { selection }),

      rightPanel: null,
      setRightPanel: (rightPanel) => set({ rightPanel }),
      toggleRightPanel: (p) => set({ rightPanel: get().rightPanel === p ? null : p }),

      sidebarCollapsed: false,
      toggleSidebar: () => set({ sidebarCollapsed: !get().sidebarCollapsed }),

      paletteOpen: false,
      setPaletteOpen: (paletteOpen) => set({ paletteOpen }),

      theme: "dark",
      setTheme: (theme) => {
        applyTheme(theme);
        set({ theme });
      },
    }),
    {
      name: "pontes.ui",
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({
        investigationId: s.investigationId,
        rightPanel: s.rightPanel,
        sidebarCollapsed: s.sidebarCollapsed,
        theme: s.theme,
      }),
    },
  ),
);
