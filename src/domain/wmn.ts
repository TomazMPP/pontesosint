/**
 * From a WhatsMyName entry to an account of ours. The dataset is pinned by
 * hash, so entry names are stable and can be listed here.
 */
import type { AccountData } from "./model";
import { normalizeHandle } from "./normalize";

/** Why a name cannot be searched, or `null`. Rust checks it again before any request. */
export function usernameProblem(name: string): string | null {
  const ok = /^[\p{L}\p{N}._@-]{1,64}$/u.test(name) && /[\p{L}\p{N}]/u.test(name);
  return ok ? null : "Use até 64 letras, números, ponto, hífen, sublinhado ou @.";
}

/** Entries that find mentions, search results or copies, not the profile itself. */
const NOT_A_PROFILE = new Set([
  "Community Adobe",
  "Discord (Invite)",
  "Dota2.ru",
  "DOTAFire",
  "Evolution CMS",
  "Fanslist (OnlyFans)",
  "Folkd",
  "Greasy Fork",
  "HudsonRock",
  "Instagram (Imginn)",
  "Instagram_archives",
  "Internet Archive User Contribution Search",
  "Internet Archive Username Mentions",
  "LoLProfile",
  "Mastodon API",
  "Mixi",
  "MyNickname",
  "Roblox",
  "Scribd (Document)",
  "Searchengines",
  "Sepia Search (PeerTube)",
  "StackOverflow",
  "TruckersMP",
  "twoplustwo",
  "Xbox Gamertag",
  "Znanija",
  "Чатовка.net",
]);

/** Entries whose account lives on one of our known platforms. */
const PLATFORM: Record<string, string> = {
  "GitHub (Gists)": "github",
  "GitHub (User)": "github",
  "YouTube User2": "youtube",
  "Bluesky Domain as User": "bluesky",
  "Bluesky Username": "bluesky",
  Facebook: "facebook",
  GitLab: "gitlab",
  Instagram: "instagram",
  Medium: "medium",
  Pinterest: "pinterest",
  Reddit: "reddit",
  Spotify: "spotify",
  Steam: "steam",
  Substack: "substack",
  Telegram: "telegram",
  Threads: "threads",
  TikTok: "tiktok",
  Twitch: "twitch",
  X: "x",
};

/**
 * Letters of any script stay, since an ASCII slug of a Cyrillic name would be
 * empty. Accents come off Latin letters only ("Fórum" -> "forum"): in other
 * scripts a mark can make a different letter (й is not и).
 */
function slug(name: string): string {
  return name
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** The account an entry points to, or `null` when it does not show a profile. */
export function wmnAccount(site: string, category: string, url: string, username: string): AccountData | null {
  if (category === "archived" || NOT_A_PROFILE.has(site)) return null;
  const handle = normalizeHandle(username);
  if (!handle) return null;
  if (site === "Bluesky Username") return { platform: "bluesky", handle: `${handle}.bsky.social`, url };
  if (/mastodon/i.test(site) || site === "masto.ai") {
    // The same name on two servers is two accounts.
    const host = hostOf(url);
    return host ? { platform: "mastodon", handle: `${handle}@${host}`, url } : null;
  }
  return { platform: PLATFORM[site] ?? slug(site), handle, url };
}
