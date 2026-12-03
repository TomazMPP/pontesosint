/** What the creation dialog understands from the typed text. Pure functions. */
import type { EntityData, EntityType } from "@/domain/model";
import { dataFromLabel, dedupeKey, dedupeKeys, defaultLabel, detectSelector, normalizeDomain } from "@/domain/normalize";
import { normalizeScheme } from "@/domain/platform-id";
import { parseDateInput } from "./profile/dates";
import { fieldError, fieldsOf } from "./profile/entity-fields";

/** Type-specific fields as text, by key of `EntityData`. `site` names a platform out of the list. */
export type Values = Record<string, string>;

export interface Draft {
  type: EntityType;
  text: string;
  values: Values;
}

interface Profile {
  host: string;
  platform: string;
  /** The whole path; its first group is the value unless `query` holds it. */
  path: RegExp;
  /** A query parameter that holds the value, which must fit `value`. */
  query?: { name: string; value: RegExp };
  key?: "platform_id";
}

/** Profile pages whose path holds only the handle or the id. The first that fits wins. */
const PROFILES: Profile[] = [
  { host: "instagram.com", platform: "instagram", path: /^\/([\w.]+)$/ },
  ...["x.com", "twitter.com"].flatMap((host): Profile[] => [
    { host, platform: "x", path: /^\/(\w+)$/ },
    { host, platform: "x", path: /^\/i\/user\/(\d+)$/, key: "platform_id" },
    { host, platform: "x", path: /^\/intent\/user$/, query: { name: "user_id", value: /^\d+$/ }, key: "platform_id" },
    { host, platform: "x", path: /^\/intent\/user$/, query: { name: "screen_name", value: /^\w+$/ } },
  ]),
  { host: "facebook.com", platform: "facebook", path: /^\/profile\.php$/, query: { name: "id", value: /^\d+$/ }, key: "platform_id" },
  { host: "facebook.com", platform: "facebook", path: /^\/([\w.]+)$/ },
  { host: "tiktok.com", platform: "tiktok", path: /^\/@([\w.]+)$/ },
  { host: "youtube.com", platform: "youtube", path: /^\/@([^/]+)$/ },
  { host: "youtube.com", platform: "youtube", path: /^\/channel\/(UC[\w-]{22})$/, key: "platform_id" },
  { host: "linkedin.com", platform: "linkedin", path: /^\/in\/([^/]+)$/ },
  { host: "github.com", platform: "github", path: /^\/([\w-]+)$/ },
  { host: "gitlab.com", platform: "gitlab", path: /^\/([\w.-]+)$/ },
  { host: "reddit.com", platform: "reddit", path: /^\/(?:user|u)\/([\w-]+)$/ },
  { host: "t.me", platform: "telegram", path: /^\/(\w+)$/ },
  { host: "discord.com", platform: "discord", path: /^\/users\/(\d+)$/, key: "platform_id" },
  { host: "twitch.tv", platform: "twitch", path: /^\/(\w+)$/ },
  // The colons of a DID come encoded from some tools: %3A is the same address.
  { host: "bsky.app", platform: "bluesky", path: /^\/profile\/(did(?::|%3[Aa])(?:plc|web)(?::|%3[Aa])[^/]+)$/, key: "platform_id" },
  { host: "bsky.app", platform: "bluesky", path: /^\/profile\/([^/]+)$/ },
  { host: "threads.net", platform: "threads", path: /^\/@([\w.]+)$/ },
  { host: "threads.com", platform: "threads", path: /^\/@([\w.]+)$/ },
  { host: "pinterest.com", platform: "pinterest", path: /^\/(\w+)$/ },
  { host: "medium.com", platform: "medium", path: /^\/@([\w.-]+)$/ },
  { host: "substack.com", platform: "substack", path: /^\/@([\w-]+)$/ },
  { host: "steamcommunity.com", platform: "steam", path: /^\/id\/([\w-]+)$/ },
  { host: "steamcommunity.com", platform: "steam", path: /^\/profiles\/(\d+)$/, key: "platform_id" },
  { host: "open.spotify.com", platform: "spotify", path: /^\/user\/([^/]+)$/ },
];

/** Pages of the sites themselves, which look like a profile. */
const NOT_PROFILES = new Set([
  "about",
  "explore",
  "groups",
  "home",
  "login",
  "marketplace",
  "profile.php",
  "search",
  "settings",
  "signup",
  "watch",
]);

function parseUrl(text: string): URL | null {
  const raw = text.trim();
  if (!raw || /\s/.test(raw)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    return /^https?:$/.test(url.protocol) && url.hostname.includes(".") ? url : null;
  } catch {
    return null;
  }
}

/** Account behind the address of a profile page. Null when the address is anything else. */
export function accountFromUrl(text: string): Values | null {
  const url = parseUrl(text);
  if (!url) return null;
  const host = url.hostname.replace(/^(?:www|m|mobile|old|[a-z]{2}(?:-[a-z]{2})?)\./, "");
  const path = url.pathname.replace(/\/+$/, "");
  for (const p of PROFILES) {
    const found = p.host === host ? profileValue(p, path, url.searchParams) : undefined;
    if (found && !NOT_PROFILES.has(found.toLowerCase())) {
      return { platform: p.platform, [p.key ?? "handle"]: decode(found), url: text.trim() };
    }
  }
  return null;
}

function profileValue(p: Profile, path: string, search: URLSearchParams): string | undefined {
  const match = p.path.exec(path);
  if (!match) return undefined;
  if (!p.query) return match[1];
  const value = search.get(p.query.name)?.trim();
  return value && p.query.value.test(value) ? value : undefined;
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Type the text itself gives away. Null for plain names. */
export function suggestType(text: string): EntityType | null {
  const t = text.trim();
  if (accountFromUrl(t) || /^@[^\s@]+(?:@[^\s@]+)?$/.test(t)) return "account";
  return detectSelector(t);
}

/** Types where a name may look like a selector by chance: "foto.jpg", "2024-05-01". */
const FREE_TEXT: ReadonlySet<EntityType> = new Set(["location", "event", "document", "image"]);

/** Another type the text fits better than the one it was opened with. */
export function betterType(type: EntityType, text: string): EntityType | null {
  const suggested = suggestType(text);
  if (!suggested || suggested === type || FREE_TEXT.has(type)) return null;
  // An account is also typed as an address, and "ana.silva" is a handle.
  if (type === "account" && (suggested === "url" || suggested === "domain")) return null;
  return suggested;
}

/** Fields of an account the text already answers. */
export function derivedValues(type: EntityType, text: string): Values {
  const t = text.trim();
  if (type !== "account" || !t) return {};
  const profile = accountFromUrl(t);
  if (profile) return profile;
  if (/^https?:\/\//i.test(t)) return { url: t };
  return /\s/.test(t) ? { display_name: t } : { handle: t.replace(/^@+/, "") };
}

const filled = (values: Values, key: string) => values[key]?.trim() ?? "";
const toNumber = (text: string) => Number(text.replace(",", "."));

export function draftData({ type, text, values }: Draft): EntityData {
  const data: EntityData = dataFromLabel(type, text);
  for (const { key, kind } of fieldsOf(type)) {
    const value = filled(values, key);
    if (!value) continue;
    if (kind === "coordinate") data[key] = toNumber(value);
    else if (kind === "date") data[key] = parseDateInput(value);
    else if (key === "handle") data[key] = value.replace(/^@+/, "");
    else if (key === "id_scheme") data[key] = normalizeScheme(value) ?? value;
    else if (key === "platform" && value === "other") {
      // Equal handles on two sites out of the list are two accounts.
      const site = filled(values, "site");
      if (site) data[key] = site;
    } else data[key] = value;
  }
  if (type === "document" || type === "image") {
    const evidence = filled(values, "evidence_id");
    if (evidence) data.evidence_id = evidence;
  }
  return data;
}

export function draftLabel(draft: Draft): string {
  return defaultLabel(draft.type, draftData(draft), draft.text.trim());
}

/** Key of the record this draft would be. Null when nothing makes it unique. */
export function draftKey(draft: Draft): string | null {
  return dedupeKey(draft.type, draftLabel(draft), draftData(draft));
}

/** Every key that would name the record, the main one first. */
export function draftKeys(draft: Draft): string[] {
  return dedupeKeys(draft.type, draftLabel(draft), draftData(draft));
}

/** Problems by field; `text` is the main one. */
export function draftErrors(draft: Draft): Values {
  const { type, text, values } = draft;
  const errors: Values = {};
  for (const field of fieldsOf(type)) {
    const error = fieldError(field, values[field.key] ?? "");
    if (error) errors[field.key] = error;
  }
  if (!draftLabel(draft)) errors.text = "Informe o nome ou o identificador.";
  else if (type === "email" && detectSelector(text) !== "email") errors.text = "Informe um e-mail completo, como nome@site.com.";
  else if (type === "phone" && !draftKey(draft)) errors.text = "Informe um telefone com pelo menos 5 dígitos.";
  else if (type === "domain" && !/^[^\s.@]+(?:\.[^\s.@]+)+$/.test(normalizeDomain(text))) {
    errors.text = "Informe um domínio, como site.com.br.";
  } else if (type === "url" && !parseUrl(text)) errors.text = "Informe um endereço http ou https.";

  if (type === "account") {
    if (!filled(values, "platform")) errors.platform = "Escolha a plataforma.";
    else if (values.platform === "other" && !filled(values, "site")) errors.site = "Informe o nome do site.";
    if (!["handle", "platform_id", "display_name"].some((key) => filled(values, key).replace(/^@+/, ""))) {
      errors.handle = "Informe o handle, o ID ou o nome de exibição.";
    }
    if (filled(values, "url") && !parseUrl(values.url)) errors.url = "Informe um endereço http ou https.";
  }
  if (type === "location" && !filled(values, "lat") !== !filled(values, "lon")) {
    const missing = filled(values, "lat") ? "lon" : "lat";
    errors[missing] = "Informe as duas coordenadas ou nenhuma.";
  }
  return errors;
}
