/** Unsaved edits by evidence. They survive leaving the page, not closing the app. */
import { create } from "zustand";
import type { EvidencePatch } from "@/repo/evidence";

interface Edits {
  patches: Record<string, EvidencePatch>;
  setPatch: (id: string, patch: EvidencePatch) => void;
  /** Drops what was saved. A field changed while the save ran stays unsaved. */
  clearSaved: (id: string, saved: EvidencePatch) => void;
}

export const useEdits = create<Edits>()((set) => ({
  patches: {},
  setPatch: (id, patch) => set((s) => ({ patches: { ...s.patches, [id]: patch } })),
  clearSaved: (id, saved) =>
    set((s) => {
      const unsaved = Object.entries(s.patches[id] ?? {}).filter(([k, v]) => saved[k as keyof EvidencePatch] !== v);
      return { patches: { ...s.patches, [id]: Object.fromEntries(unsaved) } };
    }),
}));
