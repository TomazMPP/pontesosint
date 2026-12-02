import { lazy, Suspense } from "react";
import { Spinner } from "@/components/ui/misc";

// The shell shows this panel on every page; what it needs loads with the first use.
const Workspace = lazy(() => import("./Workspace").then((m) => ({ default: m.Workspace })));

export function AgentPanel() {
  return (
    <Suspense fallback={<Spinner className="m-4" />}>
      <Workspace />
    </Suspense>
  );
}
