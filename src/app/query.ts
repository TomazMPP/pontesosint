/**
 * Query layer. Queries declare the tables they read in `meta.tables`; every
 * committed write announces its tables and only the affected queries refetch.
 */
import { keepPreviousData, QueryClient, useMutation, useQuery, type QueryKey } from "@tanstack/react-query";
import type { SqlDriver } from "@/lib/db/driver";
import { onTablesChanged } from "@/lib/db/events";
import { db } from "@/lib/db";
import { toast } from "@/components/ui/toast";

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: { tables?: string[] };
  }
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: Infinity, gcTime: 5 * 60_000, refetchOnWindowFocus: false, retry: false },
  },
});

onTablesChanged((tables) => {
  void queryClient.invalidateQueries({
    predicate: (q) => {
      const t = q.meta?.tables;
      return !t || t.some((name) => tables.has(name));
    },
  });
});

/** A query over the local database that refreshes when its tables change. */
export function useDb<T>(
  key: QueryKey,
  fn: (db: SqlDriver) => Promise<T>,
  tables: string[],
  opts: { enabled?: boolean; keepPrevious?: boolean } = {},
) {
  return useQuery({
    queryKey: key,
    queryFn: () => fn(db),
    meta: { tables },
    enabled: opts.enabled,
    placeholderData: opts.keepPrevious ? keepPreviousData : undefined,
  });
}

/** A write action with consistent error reporting. */
export function useAction<A, R>(fn: (args: A) => Promise<R>, opts: { success?: string; error?: string } = {}) {
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      if (opts.success) toast.show(opts.success);
    },
    onError: (e) => toast.error(opts.error ?? "Não foi possível concluir a ação", e),
  });
}
