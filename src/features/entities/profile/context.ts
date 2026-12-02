/** What every part of a profile needs: whose it is and what can be done with its statements. */
import { createContext, useContext } from "react";
import type { Entity, Investigation } from "@/domain/model";
import type { Statement } from "./statement";

export type ProfileDialog =
  | { kind: "attribute"; prop?: string }
  | { kind: "relation" }
  | { kind: "account" }
  | { kind: "edit"; statement: Statement }
  | { kind: "entity" }
  | { kind: "investigation" }
  | { kind: "compare" };

export interface Profile {
  entity: Entity;
  /** A deleted record is shown, not changed. */
  readOnly: boolean;
  /** All of them, deleted ones included: statements may still refer to those. */
  investigations: Investigation[];
  open: (dialog: ProfileDialog) => void;
  retract: (s: Statement) => void;
  restore: (s: Statement) => void;
  promote: (s: Statement) => void;
  remove: (s: Statement) => void;
  review: (s: Statement, state: "accepted" | "rejected") => void;
}

export const ProfileContext = createContext<Profile | null>(null);

export function useProfile(): Profile {
  const profile = useContext(ProfileContext);
  if (!profile) throw new Error("useProfile outside of a profile");
  return profile;
}
