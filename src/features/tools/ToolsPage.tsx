/** Collection tools: the username search, its history and, with `?run=`, the results of one. */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { Plus, Radar } from "lucide-react";
import { useDb } from "@/app/query";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { ipc } from "@/lib/ipc";
import { listRuns } from "@/repo/tools";
import { NewSearchDialog } from "./NewSearch";
import { RunHistory } from "./RunHistory";
import { RunView } from "./RunView";
import { useScan } from "./scan";
import { ScanStrip } from "./ScanStrip";

const HISTORY_LIMIT = 100;

function HistoryView() {
  const [creating, setCreating] = useState(false);
  const scanning = useScan((s) => s.scan != null);
  const info = useQuery({ queryKey: ["wmn-info"], queryFn: () => ipc.wmnInfo(), meta: { tables: [] } });
  const { data: runs, error } = useDb(["tool-runs"], (db) => listRuns(db, { limit: HISTORY_LIMIT }), ["tool_run"]);

  const newSearch = (
    <Button variant="default" disabled={!info.data || scanning} onClick={() => setCreating(true)}>
      <Plus /> Nova busca
    </Button>
  );

  return (
    <Page>
      <PageHeader
        title="Ferramentas"
        description="Busca por nome de usuário em sites públicos. Cada execução fica registrada com o que os sites responderam."
        actions={newSearch}
      />
      <ScanStrip linked />
      <PageBody>
        {info.error && (
          <p className="px-6 pt-3 text-sm text-muted-foreground">
            Não dá para buscar agora. {info.error instanceof Error ? info.error.message : String(info.error)} O histórico
            continua disponível.
          </p>
        )}
        {error && <EmptyState title="Não foi possível ler o histórico" description={error.message} />}
        {!runs && !error && <Spinner className="m-6" />}
        {runs?.length === 0 && (
          <EmptyState
            icon={<Radar />}
            title="Nenhuma busca ainda"
            description="Aqui ficam as buscas por nome de usuário, com o alcance de cada uma e o que cada site respondeu."
            action={newSearch}
          />
        )}
        {runs && runs.length > 0 && <RunHistory runs={runs} />}
        {runs?.length === HISTORY_LIMIT && (
          <p className="px-6 py-3 text-xs text-faint-foreground">As {HISTORY_LIMIT} buscas mais recentes.</p>
        )}
      </PageBody>
      {info.data && <NewSearchDialog info={info.data} open={creating} onClose={() => setCreating(false)} />}
    </Page>
  );
}

export function ToolsPage() {
  const [params] = useSearchParams();
  const recover = useScan((s) => s.recover);
  useEffect(() => {
    recover().catch((e) => toast.error("Não foi possível fechar as buscas interrompidas", e));
  }, [recover]);

  const runId = params.get("run");
  return runId ? <RunView key={runId} id={runId} /> : <HistoryView />;
}
