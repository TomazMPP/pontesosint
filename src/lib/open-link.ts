import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "@/components/ui/toast";

/** Longest address the app opens; reports refuse longer links too. */
const MAX_URL = 8000;

/**
 * The address to open: plain http(s), normalized, with the domain in punycode.
 * Null for anything else, and for a user or password before the domain, which
 * can make one site pose as another.
 */
export function openableUrl(href: string | null | undefined): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    const web = url.protocol === "http:" || url.protocol === "https:";
    if (!web || url.username || url.password || url.href.length > MAX_URL) return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Opens an http(s) address in the system browser, after a click of the person.
 * A report may hold a link this refuses, so the refusal is said, not silent.
 */
export async function openLink(href: string): Promise<void> {
  const url = openableUrl(href);
  if (!url) {
    toast.error("Este link não abre", "O app só abre links http ou https, sem usuário nem senha antes do domínio.");
    return;
  }
  try {
    if (!isTauri()) throw new Error("Disponível apenas no app desktop.");
    await openUrl(url);
  } catch (e) {
    toast.error("Não foi possível abrir o link", e);
  }
}
