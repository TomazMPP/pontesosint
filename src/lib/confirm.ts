import { isTauri } from "@tauri-apps/api/core";
import { ipc } from "./ipc";

/**
 * Asks before something destructive. In the app this is the native dialog,
 * which page content cannot imitate; the dev browser preview uses its own.
 */
export async function confirmAction(title: string, message: string, confirmLabel = "Confirmar"): Promise<boolean> {
  if (isTauri()) return ipc.confirm(title, message, confirmLabel);
  return import.meta.env.DEV ? window.confirm(`${title}\n\n${message}`) : false;
}
