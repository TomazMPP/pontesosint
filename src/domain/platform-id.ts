/**
 * Ids that platforms give to accounts. Pure functions, no I/O.
 *
 * An id means something only within its scheme. GitHub gives one account a
 * number and a node id, a Mastodon id is unique on one server only, and Steam
 * writes the same account three ways. Two ids are compared only when platform
 * and scheme agree. An id whose scheme cannot be told is not compared at all:
 * a wrong "different id" would weigh strongly against a true match.
 */
import { normalizeDomain, normalizePlatform, normalizeUrl } from "./normalize";

/** An id and its scheme: `kind`, or `kind@host` when it is unique within one server. */
export interface PlatformId {
  scheme: string;
  id: string;
}

interface Scheme {
  kind: string;
  /** Tells the scheme from the id alone, when none was given. */
  pattern?: RegExp;
  /** Unique within one server only: written `kind@host` and never guessed. */
  scoped?: boolean;
}

interface Rule {
  /** Written without a prefix in the key, as every id was before schemes. */
  primary?: string;
  /** In order: the first pattern that fits names the scheme of a bare id. */
  schemes: Scheme[];
}

/** A channel's Bot API number, -(10^12 + N): above any group's, which has up to 12 digits. */
const TELEGRAM_CHANNEL = /^-1\d{12}$/;
const TELEGRAM_CHANNEL_BASE = 1_000_000_000_000n;

/**
 * Platforms with more than one kind of id, or ids that need a server. Any
 * other platform has a single scheme, `id`, and takes any value.
 */
const RULES: Record<string, Rule> = {
  github: {
    primary: "id",
    schemes: [
      { kind: "id", pattern: /^\d+$/ },
      { kind: "node_id", pattern: /^(?:MD|[UO]_)[\w=+/-]+$/ },
    ],
  },
  steam: {
    primary: "id64",
    schemes: [
      { kind: "id64", pattern: /^7656119\d{10}$/ },
      { kind: "id3", pattern: /^\[U:1:\d+\]$/i },
      { kind: "id2", pattern: /^STEAM_[0-5]:[01]:\d+$/i },
    ],
  },
  // Bot API numbers: a user is positive, a group -N up to 12 digits, a
  // channel or supergroup -(10^12 + N), 13 digits (-100… while N is short).
  telegram: {
    primary: "user",
    schemes: [
      { kind: "user", pattern: /^\d+$/ },
      { kind: "channel", pattern: TELEGRAM_CHANNEL },
      { kind: "chat", pattern: /^-\d{1,12}$/ },
    ],
  },
  facebook: {
    primary: "id",
    schemes: [{ kind: "id", pattern: /^\d+$/ }, { kind: "app_scoped", scoped: true }],
  },
  mastodon: {
    schemes: [{ kind: "uri", pattern: /^https?:\/\//i }, { kind: "local", scoped: true }],
  },
  bluesky: { primary: "did", schemes: [{ kind: "did", pattern: /^did:(?:plc|web):\S+$/ }] },
  youtube: { primary: "channel", schemes: [{ kind: "channel", pattern: /^UC[\w-]{22}$/ }] },
  tiktok: {
    primary: "id",
    schemes: [
      { kind: "id", pattern: /^\d+$/ },
      { kind: "sec_uid", pattern: /^MS4wLjABAAAA[\w-]+$/ },
    ],
  },
  reddit: { primary: "id", schemes: [{ kind: "id", pattern: /^(?:t2_)?[a-z0-9]+$/i }] },
};

/** Own keys only: a platform named "constructor" must not find Object's. */
const own = <T>(table: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

/** `kind` or `kind@host`, lower case. Null when it is not a scheme. */
export function normalizeScheme(raw: string): string | null {
  const [kind = "", host, ...rest] = raw.trim().toLowerCase().replace(/\s+/g, "").split("@");
  if (!/^[a-z0-9_-]+$/.test(kind) || rest.length) return null;
  if (host === undefined) return kind;
  const server = normalizeDomain(host);
  return /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u.test(server) ? `${kind}@${server}` : null;
}

const STEAM_ID64_BASE = 76561197960265728n;

/** One spelling per id: Steam's three become ID64, prefixes and signs that name the scheme go. */
function canonical(platform: string, scheme: string, id: string): PlatformId {
  switch (platform) {
    case "steam": {
      const id2 = /^STEAM_[0-5]:([01]):(\d+)$/i.exec(id);
      const id3 = /^\[U:1:(\d+)\]$/i.exec(id);
      const account = id2 ? BigInt(id2[2]) * 2n + BigInt(id2[1]) : id3 ? BigInt(id3[1]) : null;
      return account === null ? { scheme, id } : { scheme: "id64", id: String(STEAM_ID64_BASE + account) };
    }
    case "telegram":
      if (scheme === "channel" && TELEGRAM_CHANNEL.test(id)) {
        return { scheme, id: String(BigInt(id.slice(1)) - TELEGRAM_CHANNEL_BASE) };
      }
      return { scheme, id: scheme === "chat" ? id.replace(/^-(?=\d)/, "") : id };
    case "reddit":
      return { scheme, id: scheme === "id" ? id.replace(/^t2_/i, "").toLowerCase() : id };
    case "mastodon":
      return { scheme, id: scheme === "uri" ? normalizeUrl(id) : id };
    default:
      return { scheme, id };
  }
}

/**
 * The scheme and canonical spelling of an id, from the scheme declared with
 * it or, failing that, from its shape. Null when it cannot be compared: an
 * empty id, a scheme that is not one, a server-scoped id without its server,
 * or a bare id that fits none of the platform's schemes.
 */
export function resolvePlatformId(platform: unknown, value: unknown, declared?: unknown): PlatformId | null {
  const p = typeof platform === "string" ? normalizePlatform(platform) : "";
  const id = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  if (!p || !id) return null;
  const rule = own(RULES, p);
  const given = typeof declared === "string" ? declared.trim() : "";
  if (given) {
    const scheme = normalizeScheme(given);
    if (!scheme) return null;
    const scoped = rule?.schemes.some((s) => s.scoped && s.kind === scheme);
    return scoped ? null : canonical(p, scheme, id);
  }
  if (!rule) return { scheme: "id", id };
  const fit = rule.schemes.find((s) => !s.scoped && s.pattern?.test(id));
  return fit ? canonical(p, fit.kind, id) : null;
}

type AccountIdData = { platform?: unknown; platform_id?: unknown; id_scheme?: unknown };

/** The id an account record carries in its data. */
export function accountId(data: AccountIdData): PlatformId | null {
  return resolvePlatformId(data.platform, data.platform_id, data.id_scheme);
}

/**
 * Key that makes an account unique by its id. The platform's main scheme is
 * written bare, so keys made before schemes existed still match.
 */
export function platformIdKey(platform: string, ref: PlatformId): string {
  const p = normalizePlatform(platform);
  const rule = own(RULES, p);
  const primary = rule ? rule.primary : "id";
  return ref.scheme === primary ? `account:${p}#${ref.id}` : `account:${p}#${ref.scheme}:${ref.id}`;
}

/** Two ids that can be told equal or different: same platform, same scheme. */
export function comparable(a: { platform: string } & PlatformId, b: { platform: string } & PlatformId): boolean {
  return a.platform === b.platform && a.scheme === b.scheme;
}

/**
 * Two accounts that their ids tell apart: same platform and scheme, another
 * id. Accounts without comparable ids are not told apart.
 */
export function idsDiffer(a: AccountIdData, b: AccountIdData): boolean {
  const x = accountId(a);
  const y = accountId(b);
  if (!x || !y) return false;
  const platform = (d: AccountIdData) => normalizePlatform(String(d.platform));
  return comparable({ platform: platform(a), ...x }, { platform: platform(b), ...y }) && x.id !== y.id;
}

/** Epochs of the platforms whose ids carry their creation time (snowflakes). */
const SNOWFLAKE_EPOCH: Record<string, bigint> = { discord: 1420070400000n, x: 1288834974657n };

/**
 * When a snowflake id was made, as ISO time: a hint of the account's age that
 * the id itself gives, never a claim. Older X ids are sequential and have none.
 */
export function snowflakeTime(platform: unknown, ref: PlatformId | null): string | null {
  const epoch = typeof platform === "string" ? own(SNOWFLAKE_EPOCH, normalizePlatform(platform)) : undefined;
  if (epoch === undefined || !ref || ref.scheme !== "id" || !/^\d{15,20}$/.test(ref.id)) return null;
  return new Date(Number((BigInt(ref.id) >> 22n) + epoch)).toISOString();
}
