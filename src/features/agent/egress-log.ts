/**
 * The "Saiu da máquina" list of the session log. A username scan asks hundreds
 * of sites in one tool call, each request with its own row: the rows of one
 * call show as one entry that opens to them. Every other row stands alone.
 */
import { formatBytes } from "@/lib/utils";
import type { AgentEgress, AgentRunStatus } from "@/repo/agent";
import { egressStatus, formatCount } from "./format";

export interface EgressScan {
  type: "scan";
  key: string;
  toolCallId: string;
  /** In the order they were sent. */
  rows: AgentEgress[];
  /** Distinct hosts asked. */
  hosts: number;
  /** Requests that got an HTTP status back. */
  answered: number;
  /** How the requests ended (`egressStatus`), most common first. */
  statuses: { label: string; count: number }[];
  bytesOut: number;
  /** Of the requests that recorded an answer. */
  bytesIn: number;
}

export type EgressEntry = { type: "row"; key: string; row: AgentEgress } | EgressScan;

/**
 * The rows in order, with the username rows of each tool call gathered into
 * one entry where the first of them was. A username row without a tool call
 * counts as a scan of its own in the budget, so it stands alone here too.
 * `runStatus`: the status of the run of the rows (`egressStatus`).
 */
export function egressEntries(rows: readonly AgentEgress[], runStatus: AgentRunStatus): EgressEntry[] {
  type Slot = Extract<EgressEntry, { type: "row" }> | { type: "scan"; toolCallId: string; rows: AgentEgress[] };
  const slots: Slot[] = [];
  const scans = new Map<string, AgentEgress[]>();
  for (const row of rows) {
    if (row.kind !== "username" || row.tool_call_id === null) {
      slots.push({ type: "row", key: row.id, row });
      continue;
    }
    let scan = scans.get(row.tool_call_id);
    if (!scan) {
      scan = [];
      scans.set(row.tool_call_id, scan);
      slots.push({ type: "scan", toolCallId: row.tool_call_id, rows: scan });
    }
    scan.push(row);
  }
  return slots.map((s) => (s.type === "scan" ? summarize(s.toolCallId, s.rows, runStatus) : s));
}

function summarize(toolCallId: string, rows: AgentEgress[], runStatus: AgentRunStatus): EgressScan {
  const statuses = new Map<string, number>();
  for (const row of rows) {
    const label = egressStatus(row, runStatus);
    statuses.set(label, (statuses.get(label) ?? 0) + 1);
  }
  return {
    type: "scan",
    key: `scan-${toolCallId}`,
    toolCallId,
    rows,
    hosts: new Set(rows.map((r) => r.host)).size,
    answered: rows.filter((r) => r.http_status !== null).length,
    statuses: [...statuses]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    bytesOut: rows.reduce((sum, r) => sum + r.bytes_out, 0),
    bytesIn: rows.reduce((sum, r) => sum + (r.bytes_in ?? 0), 0),
  };
}

const plural = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;

/** The line of a scan: how many requests, to how many hosts, how they ended and the bytes. */
export function scanSummary(scan: EgressScan): string {
  return [
    plural(scan.rows.length, "pedido", "pedidos"),
    plural(scan.hosts, "site", "sites"),
    scan.answered === 1 ? "1 respondeu" : `${formatCount(scan.answered)} responderam`,
    scan.statuses.map((s) => `${s.label}: ${formatCount(s.count)}`).join(", "),
    `${formatBytes(scan.bytesOut)} enviados`,
    `${formatBytes(scan.bytesIn)} recebidos`,
  ].join(" · ");
}
