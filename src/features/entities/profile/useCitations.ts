/** Citations of a list of statements, by statement id. One read per kind for the whole list. */
import { useMemo } from "react";
import { useDb } from "@/app/query";
import { citationsFor, type CitationView } from "@/repo/evidence";
import { liveCitations } from "./fact";
import type { Statement } from "./statement";

export type Citations = ReadonlyMap<string, CitationView[]>;

const idsOf = (statements: Statement[], kind: Statement["kind"]) =>
  statements.filter((s) => s.kind === kind).map((s) => s.row.id);

export function useCitations(statements: Statement[]): Citations {
  const attributes = idsOf(statements, "attribute");
  const relations = idsOf(statements, "relation");
  const { data } = useDb(
    ["profile-citations", attributes, relations],
    async (db) =>
      (
        await Promise.all([citationsFor(db, "attribute", attributes), citationsFor(db, "relation", relations)])
      ).flat(),
    ["citation", "evidence", "source"],
    { keepPrevious: true },
  );
  return useMemo(() => {
    const byStatement = new Map<string, CitationView[]>();
    for (const c of liveCitations(data ?? [])) {
      const list = byStatement.get(c.target_id);
      if (list) list.push(c);
      else byStatement.set(c.target_id, [c]);
    }
    return byStatement;
  }, [data]);
}
