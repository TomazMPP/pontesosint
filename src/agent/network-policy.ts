/**
 * What a search or a page read may carry out of the machine (docs/agente.md,
 * sections 8 and 9). The checks are heuristics; failing one only means a
 * person looks before it leaves.
 */
import { normalizeText } from "@/domain/normalize";
import type { SearchProvider } from "@/lib/ipc";
import type { ApprovalSpec, NetworkCheck, RunState } from "./types";

export const MAX_QUERY = 120;
const MAX_URL = 500;
/** This many words in a row, equal to something read from the base, is an excerpt. */
const EXCERPT_WORDS = 5;

/** Services made to collect what is sent to them. */
const DENIED_DOMAINS = [
  "beeceptor.com",
  "burpcollaborator.net",
  "canarytokens.com",
  "interact.sh",
  "ngrok-free.app",
  "ngrok.app",
  "ngrok.io",
  "oast.fun",
  "oast.live",
  "oast.me",
  "oast.pro",
  "pipedream.net",
  "requestbin.com",
  "requestcatcher.com",
  "webhook.site",
];

const SEARCH_LABEL: Record<SearchProvider, string> = { brave: "Brave", tavily: "Tavily", exa: "Exa" };

// ------------------------------------------------------------------ texts

const URL_PATTERN = /https?:\/\/[^\s<>"'`´“”ˆ]+/gi;

/** Addresses written in a text, without the punctuation that closes a sentence. */
export function urlsIn(text: string): string[] {
  return (text.match(URL_PATTERN) ?? []).map((url) => url.replace(/[.,;:!?)\]}]+$/, ""));
}

/** Percent encoding undone, three layers of it at most. A bad byte spoils only itself. */
function decoded(text: string, layers = 3): string {
  const plain = text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    const bytes = run.slice(1).split("%").map((hex) => parseInt(hex, 16));
    return new TextDecoder().decode(Uint8Array.from(bytes));
  });
  return plain === text || layers === 1 ? plain : decoded(plain, layers - 1);
}

function words(text: string): string[] {
  return normalizeText(decoded(text)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function hasExcerpt(payload: string, localText: string[]): boolean {
  const sent = words(payload);
  if (sent.length < EXCERPT_WORDS) return false;
  const corpus = ` ${localText.flatMap(words).join(" ")} `;
  for (let i = 0; i + EXCERPT_WORDS <= sent.length; i++) {
    if (corpus.includes(` ${sent.slice(i, i + EXCERPT_WORDS).join(" ")} `)) return true;
  }
  return false;
}

/** Long runs of letters and digits that read like an encoded blob. */
function hasBlob(payload: string): boolean {
  const plain = decoded(payload);
  const tokens: string[] = plain.match(/[A-Za-z0-9+=]{24,}/g) ?? [];
  // With "-" and "_" the address of a page looks the same, but for the mixed case.
  const dashed = plain.match(/[A-Za-z0-9_=-]{24,}/g) ?? [];
  tokens.push(...dashed.filter((token) => /[a-z]/.test(token) && /[A-Z]/.test(token)));
  return tokens.some((token) => /\d/.test(token) && /[A-Za-z]/.test(token) && entropy(token) > 3.5);
}

/** Bits per character. */
function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  return [...counts.values()].reduce((sum, n) => sum - (n / text.length) * Math.log2(n / text.length), 0);
}

function isDenied(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  return DENIED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** A handle, an e-mail or a domain: one word, of the characters those have. */
const WORD_SELECTOR = /^[\p{L}\p{N}._@+-]{1,64}$/u;
const PHONE = /^\+?[\d\s().-]{7,24}$/;

/** One selector and nothing else, or something the person typed. */
function isSelector(query: string, { prompts, seenUrls }: RunState): boolean {
  const text = query.trim().replace(/^"(.*)"$/, "$1");
  if (WORD_SELECTOR.test(text) || PHONE.test(text) || seenUrls.has(text)) return true;
  // As typed but for the case: a looser comparison lets through characters nobody sees.
  return prompts.some((prompt) => typed(prompt).includes(typed(text)));
}

function typed(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/\s+/g, " ");
}

// ------------------------------------------------------------------ decisions

export function searchApproval(query: string, run: RunState): ApprovalSpec | null {
  const checks: NetworkCheck[] = [
    { label: `A consulta tem até ${MAX_QUERY} caracteres`, ok: query.length <= MAX_QUERY },
    { label: "A consulta é um seletor, ou algo que você escreveu", ok: isSelector(query, run) },
    { label: "Não há trechos da sua base", ok: !hasExcerpt(query, run.localText) },
    { label: "Não há texto codificado", ok: !hasBlob(query) },
  ];
  const egress = { recipient: SEARCH_LABEL[run.searchProvider], payload: query };
  return decide(run, checks, checks.every((c) => c.ok), egress, "Busca na web");
}

export function fetchApproval(url: string, run: RunState): ApprovalSpec | null {
  const seen = run.seenUrls.has(url);
  const clean = !hasExcerpt(url, run.localText) && !hasBlob(url);
  const checks: NetworkCheck[] = [
    { label: "O endereço já apareceu no seu pedido ou em uma leitura", ok: seen },
    { label: "O domínio não está na lista de bloqueio", ok: !isDenied(url) },
    { label: `O endereço tem até ${MAX_URL} caracteres`, ok: url.length <= MAX_URL },
    { label: "Não há trechos da sua base nem texto codificado", ok: clean },
  ];
  // An address that came ready carries nothing of ours; one the model wrote may.
  return decide(run, checks, !isDenied(url) && (seen || clean), { recipient: hostOf(url), payload: url }, "Leitura de página");
}

function decide(
  run: RunState,
  checks: NetworkCheck[],
  carriesNothing: boolean,
  egress: { recipient: string; payload: string },
  what: string,
): ApprovalSpec | null {
  if (!carriesNothing) {
    const title = `${what} que pode levar dados da investigação`;
    return { kind: "external_send", title, why: "policy", critical: true, egress, checks };
  }
  const allOk = checks.every((c) => c.ok);
  if (!run.tainted || (run.autoNetwork && allOk)) return null;
  const title = `${what} depois de conteúdo externo`;
  return { kind: "tainted_network", title, why: "taint", critical: false, egress, checks };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "endereço inválido";
  }
}
