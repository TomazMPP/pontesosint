/**
 * The decision of a person about a request (docs/agente.md, section 7). It only
 * records it: the loop carries it out.
 */
import { closedCaseOfRun, getSession, listMessages, mustGetRun, type ClosedCase } from "@/repo/agent";
import { ALREADY_DECIDED, decideApproval, type Approval, type ApprovalDecision } from "@/repo/approvals";
import { getSetting } from "@/repo/audit";
import { ConflictError, NotFoundError } from "@/repo/core";
import type { DriveDeps } from "./drive";
import { DEFAULT_SEARCH_PROVIDER, runState, SEARCH_PROVIDER_KEY } from "./run-state";
import type { ApprovalSpec, ToolDef } from "./types";
import { visible } from "./visible";

export interface DecideDeps extends DriveDeps {
  confirm(title: string, message: string, label: string): Promise<boolean>;
}

type Shown = Pick<ApprovalSpec, "critical" | "diff" | "egress">;

/** Why a request of a case that is not open cannot be approved, and what the person can do. */
const CLOSED_CASE: Record<ClosedCase, string> = {
  closed: "A investigação desta sessão está encerrada. Reabra-a para aprovar o pedido, ou rejeite-o.",
  archived: "A investigação desta sessão está arquivada. Reabra-a para aprovar o pedido, ou rejeite-o.",
  deleted: "A investigação desta sessão foi excluída. Restaure-a para aprovar o pedido, ou rejeite-o.",
  missing: "A investigação desta sessão não existe mais. Rejeite o pedido.",
};

/**
 * False means the person gave up in the native dialog: the request stays open.
 * A request of a case that is not open is not approved, and stays open: saying
 * no to it is always allowed.
 */
export async function decideRequest(deps: DecideDeps, approval: Approval, decision: ApprovalDecision): Promise<boolean> {
  // A late second click gets no dialog for what is already decided.
  if (approval.status !== "pending") throw new ConflictError(ALREADY_DECIDED);
  if (decision.status === "rejected") {
    await decideApproval(deps.userCtx(), approval.id, decision);
    return true;
  }
  const closed = await closedCaseOfRun(deps.db, approval.run_id);
  if (closed) throw new ConflictError(CLOSED_CASE[closed]);
  const { payload } = approval;
  const tool = deps.registry.get(payload.tool);
  if (!tool) throw new Error("A ferramenta deste pedido não existe mais.");
  const edited = decision.editedInput === undefined ? undefined : checkEdit(tool, payload.input, decision.editedInput);
  const shown = edited === undefined ? payload : await describe(deps, approval, tool, edited);
  if (shown.critical) {
    const ok = await deps.confirm(approval.title.slice(0, 120), cut(dialogText(shown), 3900), "Aprovar");
    if (!ok) return false;
  }
  await decideApproval(deps.userCtx(), approval.id, { ...decision, editedInput: edited });
  return true;
}

/** Only the fields the tool marks may change, and the result must still be a valid input. */
function checkEdit(tool: ToolDef, before: unknown, after: unknown): unknown {
  const old = before as Record<string, unknown>;
  const next = after as Record<string, unknown>;
  for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
    if (tool.editable?.includes(key) || JSON.stringify(old[key]) === JSON.stringify(next[key])) continue;
    throw new Error(`O campo ${key} não pode ser editado.`);
  }
  const parsed = tool.input.safeParse(after);
  if (!parsed.success) throw new Error("A entrada editada não é válida.");
  return parsed.data;
}

/** What leaves or changes with the edited input, which may be more than what was asked. */
async function describe(deps: DecideDeps, approval: Approval, tool: ToolDef, input: unknown): Promise<Shown> {
  const run = await mustGetRun(deps.db, approval.run_id);
  const session = await getSession(deps.db, run.session_id);
  if (!session) throw new NotFoundError("agent_session", run.session_id);
  if (tool.permission === "W2") return tool.request(input, deps.db, { investigationId: session.investigation_id });
  const messages = await listMessages(deps.db, session.id);
  const searchProvider = await getSetting(deps.db, SEARCH_PROVIDER_KEY, DEFAULT_SEARCH_PROVIDER);
  const state = runState(run, session, messages, deps.registry, searchProvider);
  return (await tool.approval?.(input, state, deps.db)) ?? { critical: false };
}

/** Text of ours, of the base and what leaves; the reasons of the model stay out. One line per value, so none can pose as another. */
function dialogText({ diff, egress }: Shown): string {
  const parts: string[] = [];
  if (egress) parts.push(`Sai da máquina para: ${egress.recipient}\nConteúdo: ${oneLine(egress.payload)}`);
  if (diff) parts.push(`Antes\n${card(diff.before)}`, `Depois\n${card(diff.after)}`);
  return parts.join("\n\n") || "Confira o pedido no painel antes de aprovar.";
}

function card(value: unknown): string {
  return Object.entries(value as Record<string, unknown>)
    .map(([label, text]) => `${label}: ${cut(oneLine(String(text)), 300)}`)
    .join("\n");
}

const oneLine = (text: string) => visible(text).replace(/\s+/g, " ");

function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "")}… (continua no painel)`;
}
