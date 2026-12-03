/**
 * Words of the identity signals, in one place for the review screens, the
 * agent's approval card and the report: a signal reads the same everywhere.
 */
import type { Actor } from "@/repo/core";

/** Name of the signals a person writes by hand; the text is in `detail`. */
export const MANUAL_SIGNAL = "manual";

export const SIGNAL_LABEL: Record<string, string> = {
  same_platform_id: "Mesmo ID de plataforma",
  shared_verified_link: "Mesmo vínculo, fato nos dois registros",
  shared_link: "Mesmo vínculo nos dois registros",
  mutual_link: "Links nos dois sentidos",
  one_way_link: "Link em um sentido",
  same_avatar: "Mesmo avatar",
  same_website: "Mesmo site",
  same_name: "Mesmo nome",
  same_username: "Mesmo nome de usuário",
  birth_conflict: "Datas de nascimento diferentes",
  location_conflict: "Localizações diferentes",
  different_platform: "Plataformas diferentes",
  different_platform_id: "IDs de plataforma diferentes",
  [MANUAL_SIGNAL]: "Registrado à mão",
};

/** A known kind in words; an unknown one as it is, without underscores. */
export const signalLabel = (signal: string) => SIGNAL_LABEL[signal] ?? signal.replaceAll("_", " ");

/** Who reported a signal, when it was a machine; a person's own signal needs no warning. */
function machineReporter(actor: Actor | undefined): string | null {
  if (actor?.startsWith("agent:")) return "pelo agente";
  if (actor?.startsWith("tool:")) return "por uma ferramenta";
  return null;
}

/**
 * The name of a signal: what a machine reported nobody checked, and the name
 * says so. A machine's signal without a kind is stored as `manual`, which it
 * is not, so it is named by who reported it.
 */
export function signalName(s: { signal: string; reported_by?: Actor }): string {
  const by = machineReporter(s.reported_by);
  if (!by) return signalLabel(s.signal);
  return s.signal === MANUAL_SIGNAL ? `Relatado ${by}` : `${signalLabel(s.signal)}, relatado ${by}`;
}
