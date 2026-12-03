/**
 * R1: reads of the network, all through Rust. What comes back is untrusted;
 * the raw bytes go to the vault, never to the model.
 */
import { z } from "zod";
import { usernameProblem } from "@/domain/wmn";
import { ipc, type WmnObservation } from "@/lib/ipc";
import { createEvidence } from "@/repo/evidence";
import { failRun, listResults, recordWmnRun, startWmnRun } from "@/repo/tools";
import { fetchApproval, searchApproval } from "../network-policy";
import { formatQuantity } from "../numbers";
import { agentTool, type ToolDef } from "../types";
import { MAX_TEXT } from "./read";

const webSearch = agentTool({
  name: "web_search",
  description:
    "Busca na web. A consulta sai da máquina: use um seletor específico (nome de usuário, e-mail, nome próprio), sem juntar dados da investigação nem copiar trechos da base.",
  permission: "R1",
  dbPermission: "network",
  input: z.object({ query: z.string().trim().min(1).max(400).regex(/^[^\r\n]*$/) }),
  editable: ["query"],
  async approval({ query }, run) {
    return searchApproval(query, run);
  },
  async run({ query }, ctx) {
    const found = await ipc.webSearch(ctx.runId, ctx.toolCallId, ctx.searchProvider, query);
    if (found.outcome !== "ok") throw new Error(`A busca não respondeu: ${found.detail ?? found.outcome}.`);
    return {
      summary: formatQuantity(found.results.length, "resultado da web", "resultados da web"),
      forModel: JSON.stringify(found.results),
      untrusted: found.results.length > 0,
    };
  },
});

const fetchUrl = agentTool({
  name: "fetch_url",
  description:
    "Lê uma página pública e a guarda como evidência. Use endereços que já apareceram no pedido do usuário ou em uma leitura; não monte endereços com dados da investigação.",
  permission: "R1",
  dbPermission: "network",
  input: z.object({ url: z.httpUrl().max(2000) }),
  async approval({ url }, run) {
    return fetchApproval(url, run);
  },
  async run({ url }, ctx) {
    const page = await ipc.fetchUrl(ctx.runId, ctx.toolCallId, url);
    if (page.outcome !== "ok" || !page.sha256) {
      throw new Error(`A página não foi lida: ${page.detail ?? page.outcome}. Não tente contornar.`);
    }
    const evidence = await createEvidence(ctx, {
      kind: "webpage",
      title: page.title?.trim() || page.finalUrl,
      url: page.url,
      finalUrl: page.finalUrl,
      tool: "fetch_url",
      sha256: page.sha256,
      mime: page.mime,
      size: page.size,
      contentText: page.text,
      collectedAt: page.collectedAt ?? undefined,
      investigationId: ctx.investigationId ?? undefined,
    });
    return {
      summary: `Página guardada como evidência${page.truncated ? " (só o começo)" : ""}`,
      forModel: JSON.stringify({
        evidence_id: evidence.id,
        url: page.finalUrl,
        title: page.title,
        text: page.text?.slice(0, MAX_TEXT) ?? null,
        text_cut: page.textTruncated || (page.text?.length ?? 0) > MAX_TEXT,
      }),
      untrusted: true,
      resultSha256: page.sha256,
    };
  },
});

const usernameScan = agentTool({
  name: "username_scan",
  description:
    "Procura um nome de usuário em centenas de sites. Cada pedido revela o nome a um terceiro, por isso sempre depende de aprovação. Devolve contagens e os perfis encontrados; mesmo nome não prova que é a mesma pessoa.",
  permission: "R1",
  dbPermission: "network",
  input: z.object({ username: z.string().trim().min(1).max(64) }),
  async approval({ username }) {
    const problem = usernameProblem(username);
    if (problem) throw new Error(problem);
    return {
      kind: "external_scan",
      title: "Busca de nome de usuário em centenas de sites",
      why: "class",
      critical: true,
      egress: { recipient: "Sites consultados pela busca de nome de usuário", payload: username },
    };
  },
  async run({ username }, ctx) {
    const info = await ipc.wmnInfo();
    const run = await startWmnRun(ctx, { username, investigationId: ctx.investigationId, info });
    const observations: WmnObservation[] = [];
    const stop = () => void ipc.wmnCancel().catch(() => undefined);
    ctx.signal.addEventListener("abort", stop);
    try {
      ctx.signal.throwIfAborted();
      const summary = await ipc.wmnScan(
        run.id,
        (event) => {
          // A cancel before the scan could hear it is said again.
          if (ctx.signal.aborted) stop();
          if (event.type === "result") observations.push(event.observation);
        },
        ctx.toolCallId,
      );
      await recordWmnRun(ctx.db, run.id, observations, summary, info.overridesSha);
      const found = (await listResults(ctx.db, run.id)).filter((r) => r.outcome === "found");
      return {
        summary: `${formatQuantity(found.length, "perfil encontrado", "perfis encontrados")} para "${username}"`,
        forModel: JSON.stringify({
          tool_run_id: run.id,
          counts: summary.stats,
          stopped: summary.stopped,
          found: found.map((r) => ({ site: r.site, url: r.url, entity_id: r.entity_id })),
        }),
        untrusted: true,
        resultSha256: summary.manifestSha256,
      };
    } catch (error) {
      await failRun(ctx, run.id, error instanceof Error ? error.message : String(error), info.overridesSha);
      throw error;
    } finally {
      ctx.signal.removeEventListener("abort", stop);
    }
  },
});

export const NETWORK_TOOLS: ToolDef[] = [webSearch, fetchUrl, usernameScan];
