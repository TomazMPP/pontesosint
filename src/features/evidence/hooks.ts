import { useEffect, useState } from "react";
import { useDb } from "@/app/query";
import { INVESTIGATION_TABLES, listInvestigations } from "@/repo/investigations";

export function useInvestigationsQuery() {
  return useDb(["evidence-investigations"], (db) => listInvestigations(db), INVESTIGATION_TABLES);
}

/** Investigations an evidence can be added to. */
export function useInvestigations() {
  return useInvestigationsQuery().data ?? [];
}

/** Width of an element, kept current. `null` before the first measure. */
export function useWidth() {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, width };
}
