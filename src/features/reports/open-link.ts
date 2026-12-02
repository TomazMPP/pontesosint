import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "@/components/ui/toast";
import { webUrl } from "@/domain/report/doc";

/** Opens an http(s) address in the system browser, after a click of the person. */
export async function openLink(href: string): Promise<void> {
  const url = webUrl(href);
  if (!url) return;
  try {
    if (!isTauri()) throw new Error("Disponível apenas no app desktop.");
    await openUrl(url);
  } catch (e) {
    toast.error("Não foi possível abrir o link", e);
  }
}
