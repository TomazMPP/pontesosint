/** Type-specific data of an entity as the edit form shows and reads it. Pure. */
import type { Entity, EntityData, EntityType } from "@/domain/model";
import { dataFromLabel, defaultLabel } from "@/domain/normalize";
import { parseDateInput } from "./dates";
import { DATE_HINT, typedDate } from "./statement";

export interface EntityField {
  key: string;
  label: string;
  kind: "text" | "code" | "platform" | "account_status" | "date" | "coordinate";
  /** Largest absolute value of a coordinate. */
  limit?: number;
}

const FIELDS: Partial<Record<EntityType, EntityField[]>> = {
  account: [
    { key: "platform", label: "Plataforma", kind: "platform" },
    { key: "handle", label: "Handle", kind: "code" },
    { key: "url", label: "URL", kind: "code" },
    { key: "platform_id", label: "ID na plataforma", kind: "code" },
    { key: "display_name", label: "Nome de exibição", kind: "text" },
    { key: "status", label: "Situação da conta", kind: "account_status" },
  ],
  location: [
    { key: "lat", label: "Latitude", kind: "coordinate", limit: 90 },
    { key: "lon", label: "Longitude", kind: "coordinate", limit: 180 },
  ],
  event: [{ key: "date", label: "Data", kind: "date" }],
};

export const fieldsOf = (type: EntityType): EntityField[] => FIELDS[type] ?? [];

/** Stored value as text to edit. */
export function fieldText(field: EntityField, data: EntityData): string {
  const value = data[field.key];
  if (value == null) return "";
  return field.kind === "date" ? typedDate(String(value)) : String(value);
}

const toNumber = (text: string) => Number(text.trim().replace(",", "."));

export function fieldError(field: EntityField, text: string): string | undefined {
  if (!text.trim()) return undefined;
  if (field.kind === "date" && !parseDateInput(text)) return DATE_HINT;
  if (field.kind === "coordinate") {
    const n = toNumber(text);
    const limit = field.limit ?? 180;
    if (Number.isNaN(n) || Math.abs(n) > limit) return `Use um número de -${limit} a ${limit}.`;
  }
  return undefined;
}

function fieldValue(field: EntityField, text: string): string | number | null {
  const t = text.trim();
  if (!t) return null;
  if (field.kind === "date") return parseDateInput(t);
  if (field.kind === "coordinate") return toNumber(t);
  return field.key === "handle" ? t.replace(/^@+/, "") : t;
}

/**
 * Label and data after an edit. Untouched fields keep what is stored, data the
 * form does not know about is kept, and a label derived from the data follows it.
 */
export function editedEntity(
  entity: Pick<Entity, "type" | "label" | "data">,
  label: string,
  texts: Record<string, string>,
): { label: string; data: EntityData } {
  const { type } = entity;
  const data: EntityData = { ...entity.data };
  for (const field of fieldsOf(type)) {
    const text = texts[field.key];
    if (text === undefined || text === fieldText(field, entity.data)) continue;
    const value = fieldValue(field, text);
    if (value == null) delete data[field.key];
    else data[field.key] = value;
  }
  const typed = label.trim();
  if (typed !== entity.label) return { label: typed, data: { ...data, ...dataFromLabel(type, typed) } };
  const derived = entity.label === defaultLabel(type, entity.data);
  return { label: derived ? defaultLabel(type, data, typed) : typed, data };
}
