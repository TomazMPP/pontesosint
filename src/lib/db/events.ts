/**
 * Change notifications. Every committed write announces the tables it
 * touched; the query cache invalidates exactly the queries that read them.
 * This keeps the UI consistent no matter who wrote (user, agent, tool).
 */

type Listener = (tables: ReadonlySet<string>) => void;

const listeners = new Set<Listener>();

export function onTablesChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitTablesChanged(tables: Iterable<string>) {
  const set = new Set(tables);
  if (set.size === 0) return;
  for (const fn of listeners) fn(set);
}
