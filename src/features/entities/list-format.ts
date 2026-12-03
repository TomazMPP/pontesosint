/** Text of the entity lists. Pure functions. */
import { MEMBER_ROLE_LABEL, MEMBER_ROLES, platformLabel, type Entity, type EntityType } from "@/domain/model";
import { normalizeHandle, normalizeText } from "@/domain/normalize";
import { formatPartial } from "./profile/dates";

export const ROLE_OPTIONS = MEMBER_ROLES.map((value) => ({ value, label: MEMBER_ROLE_LABEL[value] }));

/** Types whose label is the selector itself: shown in mono, like any other machine value. */
const SELECTORS: ReadonlySet<EntityType> = new Set(["account", "email", "phone", "domain", "url"]);

export const isSelector = (type: EntityType) => SELECTORS.has(type);

/** The data that tells an entity apart and that its label does not show. */
export function identifyingData(e: Pick<Entity, "type" | "label" | "data">): string {
  const { data, label } = e;
  /** The value, unless the label already says the same. */
  const extra = (v: unknown) => (v && normalizeText(String(v)) !== normalizeText(label) ? String(v) : "");
  switch (e.type) {
    case "account": {
      const handle = data.handle && normalizeHandle(data.handle) !== normalizeHandle(label) ? `@${data.handle}` : "";
      const id = data.platform_id && `#${data.platform_id}` !== label ? `#${data.platform_id}` : "";
      return [data.platform && platformLabel(data.platform), handle, id].filter(Boolean).join(" · ");
    }
    case "email":
      return extra(data.address);
    case "phone":
      return extra(data.number);
    case "domain":
      return extra(data.name);
    case "url":
      return extra(data.url);
    case "location":
      return data.lat != null && data.lon != null ? `${data.lat}, ${data.lon}` : "";
    case "event":
      return data.date ? formatPartial(data.date) : "";
    default:
      return "";
  }
}

/** "1 pessoa", "12 pessoas"; counts past the thousand keep the local separator. */
export function quantity(n: number, one: string, many: string): string {
  return `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
}
