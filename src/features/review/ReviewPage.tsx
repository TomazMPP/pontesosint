/**
 * What waits for a person: proposals of the agent and the tools, requests of
 * the agent, and records that may be one.
 */
import { useSearchParams } from "react-router";
import { useDb } from "@/app/query";
import { PageHeader } from "@/components/domain/page";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { PAIR_TABLES, listCandidatePairs } from "@/repo/matches";
import { REVIEW_TABLES, pendingCounts } from "@/repo/review";
import { approvalCount } from "./approvals";
import { ApprovalsTab, useApprovalQueue } from "./ApprovalsTab";
import { DuplicatesTab } from "./DuplicatesTab";
import { PendingTab } from "./PendingTab";

const TABS = ["pending", "approvals", "duplicates"];

export function ReviewPage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab") ?? "";
  const tab = TABS.includes(asked) ? asked : "pending";
  const [a, b] = [params.get("a"), params.get("b")];
  const { data: pending } = useDb(["review", "pending-counts"], pendingCounts, REVIEW_TABLES);
  const { data: approvals } = useApprovalQueue();
  const { data: duplicates } = useDb(["review", "duplicates"], listCandidatePairs, PAIR_TABLES);

  const showPair = (pair: [string, string] | null) =>
    setParams(pair ? { tab: "duplicates", a: pair[0], b: pair[1] } : { tab: "duplicates" }, { replace: true });

  return (
    <Tabs
      value={tab}
      onValueChange={(next) => setParams({ tab: String(next) }, { replace: true })}
      className="flex h-full min-h-0 flex-col"
    >
      <PageHeader
        title="Revisão"
        description="Propostas do agente e das ferramentas, pedidos do agente e registros que podem ser um só."
      >
        <div className="-mx-2 -mb-px overflow-x-auto pb-px [scrollbar-width:none]">
          <TabsList className="w-max border-b-0 px-0" aria-label="Seções da revisão">
            <TabsTab value="pending">
              Pendentes <span className="tabular text-xs text-faint-foreground">{pending?.total}</span>
            </TabsTab>
            <TabsTab value="approvals">
              Aprovações <span className="tabular text-xs text-faint-foreground">{approvalCount(approvals)}</span>
            </TabsTab>
            <TabsTab value="duplicates">
              Duplicatas <span className="tabular text-xs text-faint-foreground">{duplicates?.length}</span>
            </TabsTab>
          </TabsList>
        </div>
      </PageHeader>
      <TabsPanel value="pending" className="overflow-auto">
        <PendingTab />
      </TabsPanel>
      <TabsPanel value="approvals" className="overflow-auto">
        <ApprovalsTab />
      </TabsPanel>
      <TabsPanel value="duplicates">
        <DuplicatesTab pair={a && b ? [a, b] : null} onPair={showPair} />
      </TabsPanel>
    </Tabs>
  );
}
