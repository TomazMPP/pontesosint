import { useUi } from "@/app/store";

/**
 * Opens Relatórios on one investigation. That screen lists the reports of the
 * active investigation and creates new ones there by default, so a person
 * sent from another case's screen must land on that case, not on the one
 * chosen before. A case that is not open is cleared again by the active
 * investigation guard, and the screen then lists every report.
 */
export function openReportsOf(investigationId: string, navigate: (to: string) => unknown) {
  const ui = useUi.getState();
  if (ui.investigationId !== investigationId) ui.setInvestigation(investigationId);
  void navigate("/reports");
}
