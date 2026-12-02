/**
 * Routes. Hash history keeps deep links working inside the Tauri webview.
 * Feature pages load lazily so heavy modules (canvas, editor) stay out of
 * the first paint.
 */
import { createHashRouter, Navigate, useRouteError } from "react-router";
import { TriangleAlert } from "lucide-react";
import { AppShell } from "@/app/shell/AppShell";
import { EmptyState } from "@/components/ui/misc";

function RouteError() {
  const error = useRouteError();
  return (
    <EmptyState
      icon={<TriangleAlert />}
      title="Algo deu errado nesta tela"
      description={error instanceof Error ? error.message : String(error)}
      className="h-full"
    />
  );
}

/** Shown while the first lazy page loads; matches the app background. */
function BootFallback() {
  return <div className="h-dvh bg-background" />;
}

export const router = createHashRouter([
  {
    path: "/",
    element: <AppShell />,
    errorElement: <RouteError />,
    HydrateFallback: BootFallback,
    children: [
      {
        errorElement: <RouteError />,
        children: [
          { index: true, element: <Navigate to="/investigations" replace /> },
          {
            path: "investigations",
            lazy: async () => ({ Component: (await import("@/features/investigations/InvestigationsPage")).InvestigationsPage }),
          },
          {
            path: "investigations/:id",
            lazy: async () => ({ Component: (await import("@/features/investigations/InvestigationPage")).InvestigationPage }),
          },
          { path: "people", lazy: async () => ({ Component: (await import("@/features/entities/PeoplePage")).PeoplePage }) },
          { path: "entities", lazy: async () => ({ Component: (await import("@/features/entities/EntitiesPage")).EntitiesPage }) },
          { path: "entity/:id", lazy: async () => ({ Component: (await import("@/features/entities/EntityPage")).EntityPage }) },
          { path: "canvas", lazy: async () => ({ Component: (await import("@/features/canvas/CanvasIndexPage")).CanvasIndexPage }) },
          { path: "canvas/:id", lazy: async () => ({ Component: (await import("@/features/canvas/CanvasPage")).CanvasPage }) },
          { path: "evidence", lazy: async () => ({ Component: (await import("@/features/evidence/EvidencePage")).EvidencePage }) },
          { path: "tools", lazy: async () => ({ Component: (await import("@/features/tools/ToolsPage")).ToolsPage }) },
          { path: "reports", lazy: async () => ({ Component: (await import("@/features/reports/ReportsPage")).ReportsPage }) },
          { path: "reports/:id", lazy: async () => ({ Component: (await import("@/features/reports/ReportPage")).ReportPage }) },
          { path: "search", lazy: async () => ({ Component: (await import("@/features/search/SearchPage")).SearchPage }) },
          { path: "review", lazy: async () => ({ Component: (await import("@/features/review/ReviewPage")).ReviewPage }) },
          { path: "settings", lazy: async () => ({ Component: (await import("@/features/settings/SettingsPage")).SettingsPage }) },
          { path: "*", element: <Navigate to="/investigations" replace /> },
        ],
      },
    ],
  },
]);
