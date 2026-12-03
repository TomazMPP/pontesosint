/**
 * Normalization used for matching and deduplication. Pure functions, no I/O.
 */
import type { EntityData, EntityType } from "./model";
import { accountId, platformIdKey } from "./platform-id";

/** NFKC + casefold + strip diacritics + collapse whitespace. */
export function normalizeText(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}

/** Keeps digits and a leading "+". Formatting characters are dropped. */
export function normalizePhone(s: string): string {
  const t = s.trim();
  const digits = t.replace(/\D/g, "");
  return t.startsWith("+") ? `+${digits}` : digits;
}

export function normalizeDomain(s: string): string {
  let d = s.trim().toLowerCase();
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  d = d.split(/[/?#]/)[0] ?? d;
  d = d.replace(/:\d+$/, "");
  d = d.replace(/^www\./, "").replace(/\.$/, "");
  return d;
}

/** Lowercases scheme and host, drops fragment, default ports and trailing slash. */
export function normalizeUrl(s: string): string {
  const raw = s.trim();
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) u.port = "";
    let out = `${u.protocol}//${u.host}${u.pathname}${u.search}`;
    if (out.endsWith("/") && u.pathname !== "/") out = out.slice(0, -1);
    if (u.pathname === "/" && !u.search) out = out.slice(0, -1);
    return out;
  } catch {
    return raw.toLowerCase();
  }
}

export function normalizeHandle(s: string): string {
  return s.trim().replace(/^@+/, "").toLowerCase();
}

export function normalizePlatform(s: string): string {
  const p = s.trim().toLowerCase();
  if (p === "twitter") return "x";
  return p;
}

/**
 * Stable key that makes selectors (accounts, e-mails, phones, domains, URLs)
 * unique in the knowledge base. Persons and other entities return null: two
 * people with the same name are never merged automatically.
 */
export function dedupeKey(type: EntityType, label: string, data: EntityData): string | null {
  return dedupeKeys(type, label, data)[0] ?? null;
}

/**
 * Every key that names the record, the main one first. An account with an id
 * is also named by its handle, so adding the handle again finds it.
 */
export function dedupeKeys(type: EntityType, label: string, data: EntityData): string[] {
  if (type !== "account") {
    const key = selectorKey(type, label, data);
    return key ? [key] : [];
  }
  const platform = typeof data.platform === "string" ? normalizePlatform(data.platform) : "";
  if (!platform) return [];
  const id = accountId(data);
  const handle = typeof data.handle === "string" ? normalizeHandle(data.handle) : "";
  return [id && platformIdKey(platform, id), handle && `account:${platform}:${handle}`].filter((k): k is string => !!k);
}

function selectorKey(type: EntityType, label: string, data: EntityData): string | null {
  switch (type) {
    case "email": {
      const v = normalizeEmail(String(data.address ?? label));
      return v ? `email:${v}` : null;
    }
    case "phone": {
      const v = normalizePhone(String(data.number ?? label));
      return v.replace("+", "").length >= 5 ? `phone:${v}` : null;
    }
    case "domain": {
      const v = normalizeDomain(String(data.name ?? label));
      return v ? `domain:${v}` : null;
    }
    case "url": {
      const v = normalizeUrl(String(data.url ?? label));
      return v ? `url:${v}` : null;
    }
    default:
      return null;
  }
}

/** Canonical, display-friendly label for selector entities. */
export function defaultLabel(type: EntityType, data: EntityData, fallback = ""): string {
  switch (type) {
    case "email":
      return data.address ? normalizeEmail(data.address) : fallback;
    case "phone":
      return data.number ? data.number.trim() : fallback;
    case "domain":
      return data.name ? normalizeDomain(data.name) : fallback;
    case "url":
      return data.url ? String(data.url).trim() : fallback;
    case "account": {
      if (data.handle) return `@${normalizeHandle(data.handle)}`;
      if (data.display_name) return data.display_name;
      // An account known only by its id, as on a Discord profile address.
      const id = data.platform_id == null ? "" : String(data.platform_id).trim();
      return id ? `#${id}` : fallback;
    }
    default:
      return fallback;
  }
}

/** Builds the type-specific data from a label typed in a quick-add box. */
export function dataFromLabel(type: EntityType, label: string): EntityData {
  const v = label.trim();
  switch (type) {
    case "email":
      return { address: normalizeEmail(v) };
    case "phone":
      return { number: v };
    case "domain":
      return { name: normalizeDomain(v) };
    case "url":
      return { url: v };
    default:
      return {};
  }
}

/** Guesses the selector type of a raw string (for paste-to-add and search). */
export function detectSelector(raw: string): EntityType | null {
  const s = raw.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "email";
  if (/^https?:\/\//i.test(s)) return "url";
  if (/^\+?[\d\s().-]{7,}$/.test(s) && s.replace(/\D/g, "").length >= 7) return "phone";
  if (/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s)) return "domain";
  return null;
}
