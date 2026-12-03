/** Pairs of records that may be one, and the pairs already decided. */
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Equal } from "lucide-react";
import { useDb } from "@/app/query";
import { DataTable, type Column } from "@/components/domain/data-table";
import { EntityIcon } from "@/components/domain/entity-icon";
import { Button } from "@/components/ui/button";
import { EmptyState, ReadError, Spinner } from "@/components/ui/misc";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { entityName } from "@/domain/model";
import { cn } from "@/lib/utils";
import { PAIR_TABLES, isClosed, listCandidatePairs, listJudgements, orderPair, type PairEnd } from "@/repo/matches";
import { PairCompare } from "./PairCompare";
import { endLabel } from "./identity";
import { candidateRows, judgementRows, type PairRow } from "./pair-rows";

type View = "open" | "decided";

/** An end of a pair by its on-screen name: an account says its platform, so equal handles read apart. */
const pairName = (end: PairEnd) => endLabel({ ...end, label: entityName(end) });

const columns: Column<PairRow>[] = [
  {
    id: "pair",
    header: "Par",
    cell: (row) => (
      <div className="flex min-w-0 flex-col gap-0.5 py-2">
        {[row.a, row.b].map((end) => (
          <span key={end.id} className="flex min-w-0 items-center gap-1.5 text-sm">
            <EntityIcon type={end.type} className="size-3 shrink-0" />
            <span className="truncate" title={pairName(end)}>
              {pairName(end)}
            </span>
          </span>
        ))}
        {row.lines.map((line) => (
          <span key={line} className="text-xs break-words text-muted-foreground">
            {line}
          </span>
        ))}
      </div>
    ),
    className: "w-full max-w-0 whitespace-normal",
  },
];

export function DuplicatesTab({
  pair,
  onPair,
}: {
  pair: [string, string] | null;
  onPair: (pair: [string, string] | null) => void;
}) {
  const navigate = useNavigate();
  const [view, setView] = useState<View>("open");
  const paneRef = useRef<HTMLElement>(null);
  const candidates = useDb(["review", "duplicates"], listCandidatePairs, PAIR_TABLES);
  const judgements = useDb(["review", "judgements"], (db) => listJudgements(db, { includeDeleted: true }), PAIR_TABLES);

  const open = useMemo(() => candidates.data && candidateRows(candidates.data), [candidates.data]);
  const decided = useMemo(() => judgements.data && judgementRows(judgements.data.filter(isClosed)), [judgements.data]);
  const rows = view === "open" ? open : decided;
  const error = view === "open" ? candidates.error : judgements.error;

  const pairKey = pair && orderPair(...pair).join(":");
  const choose = (row: PairRow) => onPair([row.a.id, row.b.id]);
  const empty =
    view === "open" ? (
      <EmptyState
        icon={<Equal />}
        title="Nenhum par a decidir"
        description="Aqui ficam registros com o mesmo nome ou o mesmo valor, e os pares que o agente propõe."
        action={<Button onClick={() => navigate("/entities")}>Ver entidades</Button>}
      />
    ) : (
      <EmptyState
        icon={<Equal />}
        title="Nenhuma decisão ainda"
        description="Aqui ficam os pares que você uniu ou separou, com a opção de desfazer."
        action={<Button onClick={() => setView("open")}>Ver pares a decidir</Button>}
      />
    );

  return (
    <div className="@container h-full min-h-0">
      <div className="flex h-full min-h-0 flex-col @min-[880px]:flex-row">
        <div
          className={cn("flex min-h-0 min-w-0 flex-1 flex-col", pair && "@min-[880px]:w-80 @min-[880px]:flex-none")}
        >
          <div className="flex shrink-0 items-center px-6 py-3">
            <Tabs value={view} onValueChange={(v) => setView(v as View)}>
              <SegmentedList aria-label="Pares">
                <SegmentedTab value="open">
                  A decidir <span className="tabular text-faint-foreground">{open?.length}</span>
                </SegmentedTab>
                <SegmentedTab value="decided">
                  Decididos <span className="tabular text-faint-foreground">{decided?.length}</span>
                </SegmentedTab>
              </SegmentedList>
            </Tabs>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {error && !rows ? (
              <ReadError title="Não foi possível ler os pares" error={error} />
            ) : !rows ? (
              <Spinner className="mx-6 my-4" />
            ) : (
              <DataTable
                aria-label={view === "open" ? "Pares a decidir" : "Pares decididos"}
                rows={rows}
                columns={columns}
                rowKey={(row) => row.key}
                selectedKey={pairKey}
                onSelect={choose}
                onOpen={(row) => {
                  choose(row);
                  paneRef.current?.focus();
                }}
                empty={empty}
              />
            )}
          </div>
        </div>
        {pair && (
          <aside
            ref={paneRef}
            tabIndex={-1}
            aria-label="Comparação do par"
            className="h-3/5 min-h-0 min-w-0 shrink-0 border-t border-border outline-none @min-[880px]:h-auto @min-[880px]:flex-1 @min-[880px]:border-t-0 @min-[880px]:border-l"
          >
            <PairCompare key={pairKey} aId={pair[0]} bId={pair[1]} onClose={() => onPair(null)} />
          </aside>
        )}
      </div>
    </div>
  );
}
