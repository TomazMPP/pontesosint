/**
 * What the panel keeps while it is closed: which session is open, what was
 * typed and the answer being written. The panel unmounts when the person goes
 * to another tab, and a run goes on without it.
 */
import { create } from "zustand";
import type { DriveEvent } from "@/agent/drive";

/** The answer being written. What is done comes from the database. */
export interface Live {
  step: number;
  text: string;
  reasoning: string;
  /** Tool whose input is being written. */
  tool: string | null;
}

export function applyEvent(live: Live | undefined, event: DriveEvent): Live {
  const now = live ?? { step: 0, text: "", reasoning: "", tool: null };
  switch (event.type) {
    case "step":
      return { step: event.step, text: "", reasoning: "", tool: null };
    case "text":
      return { ...now, text: now.text + event.delta };
    case "reasoning":
      return { ...now, reasoning: now.reasoning + event.delta };
    case "tool_input":
      return { ...now, tool: event.name };
  }
}

interface PanelState {
  /** Per investigation: no entry is the list, "new" is the form, anything else is a session. */
  open: Record<string, string | undefined>;
  show: (scope: string, view: string | undefined) => void;
  /** Unsent text, by session or form. */
  drafts: Record<string, string | undefined>;
  setDraft: (key: string, text: string) => void;
  live: Record<string, Live | undefined>;
  onEvent: (runId: string, event: DriveEvent) => void;
}

export const NEW_SESSION = "new";

export const usePanel = create<PanelState>()((set) => ({
  open: {},
  show: (scope, view) => set((s) => ({ open: { ...s.open, [scope]: view } })),
  drafts: {},
  setDraft: (key, text) => set((s) => ({ drafts: { ...s.drafts, [key]: text } })),
  live: {},
  onEvent: (runId, event) => set((s) => ({ live: { ...s.live, [runId]: applyEvent(s.live[runId], event) } })),
}));
