/** What leaves the machine when a session starts, and to whom (docs/agente.md, section 9). */
import { systemPrompt } from "@/agent/prompt";
import type { AgentTask } from "@/agent/tasks";
import type { ProviderId } from "@/agent/types";
import type { SearchProvider } from "@/lib/ipc";
import { Disclosure, Verbatim } from "./bits";
import { PROVIDERS, SEARCH_LABEL } from "./config";
import { registry, usesNetwork } from "./tools";

export function EgressPreview({
  task,
  investigation,
  provider,
  search,
}: {
  task: AgentTask;
  investigation: { id: string; title: string } | null;
  provider: ProviderId;
  /** Null when the keychain could not be read. */
  search: { provider: SearchProvider; hasKey: boolean | null };
}) {
  const { recipient, host } = PROVIDERS[provider];
  const tools = JSON.stringify(registry.specs(task.tools), null, 2);
  return (
    <section aria-label="O que sai da máquina" className="flex min-w-0 flex-col gap-2 border-t border-border pt-4 text-sm">
      <h3 className="font-medium">O que sai da máquina</h3>
      <p>
        Para {recipient}, em <code className="font-mono text-xs break-all">{host}</code>.
      </p>
      {provider === "ollama" && (
        <p className="text-xs text-muted-foreground">
          O pedido não sai da máquina. Se o seu Ollama repassar o modelo à nuvem dele, o Pontes não tem como saber.
        </p>
      )}
      <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted-foreground marker:text-faint-foreground">
        <li>
          No primeiro pedido: as instruções e os avisos do app,{" "}
          {investigation ? "o título e o id da investigação, " : "sem investigação, "}
          {task.tools.length} ferramentas e a sua mensagem.
        </li>
        <li>
          Nos seguintes: a conversa inteira de novo, com o que as ferramentas leram. São itens da base, trechos de
          evidência e páginas.
        </li>
        {usesNetwork(task) && <NetworkLine search={search} />}
        <li>O corpo exato de cada pedido fica no registro da sessão.</li>
      </ul>
      <div className="flex flex-col">
        <Disclosure summary="Instruções do app">
          <Verbatim label="Instruções do app" text={systemPrompt(task, investigation)} />
        </Disclosure>
        <Disclosure summary="Ferramentas, como o modelo as recebe">
          <Verbatim label="Ferramentas" text={tools} />
        </Disclosure>
      </div>
    </section>
  );
}

function NetworkLine({ search }: { search: { provider: SearchProvider; hasKey: boolean | null } }) {
  const label = SEARCH_LABEL[search.provider];
  return (
    <li>
      Buscas vão para {label}
      {search.hasKey === false && " (sem chave, então a busca vai falhar)"}. Páginas lidas vão direto ao site. A procura de
      nome de usuário vai a centenas de sites e sempre pede aprovação.
    </li>
  );
}
