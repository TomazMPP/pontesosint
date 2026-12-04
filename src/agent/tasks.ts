/**
 * The person picks a task and the session gets only its tools. The list is
 * fixed for the session: it is part of the cached prefix of every request.
 */
export type TaskId =
  | "investigate"
  | "username_search"
  | "summarize_evidence"
  | "draft_section"
  | "organize_canvas"
  | "suggest_report"
  | "resolve_identities";

export interface AgentTask {
  id: TaskId;
  label: string;
  goal: string;
  tools: string[];
  /** What the person picks before starting: the session works only on it. */
  target?: "canvas" | "report";
  /** Works only inside an investigation. A task with a target always does. */
  needsInvestigation?: boolean;
}

export const needsInvestigation = (task: AgentTask) => task.needsInvestigation === true || task.target !== undefined;

export const NO_INVESTIGATION = "Esta tarefa trabalha dentro de uma investigação. Abra uma para começar.";

const READ = [
  "kb_search",
  "get_entity",
  "list_attributes",
  "list_relations",
  "get_evidence",
  "citations_for",
  "list_notes",
  "pending_review",
];

/** The Anthropic API takes at most 20 strict tools per request. */
export const MAX_TASK_TOOLS = 20;

export const TASKS: AgentTask[] = [
  {
    id: "investigate",
    label: "Trabalhar na investigação",
    needsInvestigation: true,
    goal: "Faça o que a pessoa pedir com o que esta investigação já tem: proponha entidades, atributos e relações, ponha na investigação entidades que já estão na base, escreva notas e peça o que só a pessoa decide, como unir dois registros ou promover algo a fato. O que você propõe entra pendente; pôr na investigação uma entidade que já existe vale na hora. Atributo e relação precisam de uma evidência que os sustente: se a fonte é só o que a pessoa contou, proponha as entidades e peça que ela importe a fonte em Evidências, Importar (um texto colado serve). Nunca cite uma evidência que não sustenta o que você propõe. Esta tarefa não consulta a internet: para isso existe a tarefa Pesquisar username.",
    tools: [
      ...READ,
      "entity_history",
      "propose_entity",
      "propose_attribute",
      "propose_relation",
      "add_note",
      "cite_evidence",
      "add_to_investigation",
      "update_plan",
      "propose_match",
      "request_merge",
      "request_fact",
      "request_status",
    ],
  },
  {
    id: "username_search",
    label: "Pesquisar username",
    goal: "Pesquise um nome de usuário ou outro seletor: veja o que a base já tem, consulte fontes públicas e proponha contas, atributos e relações com evidência. Nomes de usuário iguais não provam que é a mesma pessoa.",
    tools: [
      ...READ,
      "entity_history",
      "web_search",
      "fetch_url",
      "username_scan",
      "propose_entity",
      "propose_attribute",
      "propose_relation",
      "add_note",
      "cite_evidence",
      "add_to_investigation",
      "update_plan",
    ],
  },
  {
    id: "summarize_evidence",
    label: "Resumir evidências",
    goal: "Leia as evidências pedidas, resuma o que sustentam e o que as contradiz, e proponha notas e atributos com citação. Quando algo já registrado parecer errado ou pronto para mudar de status, peça com as ferramentas request_*.",
    tools: [
      ...READ,
      "propose_attribute",
      "add_note",
      "cite_evidence",
      "update_plan",
      "request_fact",
      "request_status",
      "request_hypothesis_state",
      "request_retract",
      "request_delete",
      "request_restore",
      "request_unlink",
    ],
  },
  {
    id: "draft_section",
    label: "Rascunhar seção",
    goal: "Escreva o rascunho de uma seção como nota, só com o que está na base. Cite as evidências de cada afirmação e diga o que ainda é hipótese.",
    tools: [...READ, "entity_history", "add_note", "cite_evidence", "update_plan"],
  },
  {
    id: "organize_canvas",
    label: "Organizar canvas",
    target: "canvas",
    goal: "Organize o canvas escolhido: leia como ele está, traga entidades, evidências e notas da investigação, agrupe, arrume o layout e proponha relações com as evidências que as sustentam. Cada lote aparece para a pessoa manter ou desfazer, e toda relação entra como pendente. Se o canvas mudar enquanto você trabalha, leia de novo antes de seguir.",
    tools: [...READ, "entity_history", "canvas_read", "canvas_apply", "add_note", "update_plan"],
  },
  {
    id: "suggest_report",
    label: "Sugerir no relatório",
    target: "report",
    goal: "Leia o rascunho do relatório escolhido e sugira blocos para as seções que pedem mais, só com o que está na base: parágrafos com a evidência de cada frase, julgamentos com probabilidade e confiança, cartões de entidade e tabelas de evidência. Não repita o que o texto já diz e diga o que ainda é hipótese. Cada sugestão espera a pessoa aceitar, editar ou rejeitar.",
    tools: [...READ, "entity_history", "report_read", "report_suggest", "update_plan"],
  },
  {
    id: "resolve_identities",
    label: "Resolver identidades",
    needsInvestigation: true,
    goal: "Compare registros desta investigação que podem ser a mesma pessoa ou conta. Para cada par, procure o que indica a mesma pessoa e também o que indica pessoas diferentes, e proponha o par com os dois lados e as evidências. Nome de usuário igual não prova que é a mesma pessoa. Peça a união só quando os sinais permitirem, e deixe a decisão com a pessoa.",
    tools: [...READ, "entity_history", "propose_match", "request_merge", "add_note", "update_plan"],
  },
];

/** Inside an investigation, the task that can work on it; outside, the one that needs none. */
export const defaultTask = (hasInvestigation: boolean): TaskId =>
  hasInvestigation ? "investigate" : "username_search";

export function getTask(id: string | null): AgentTask {
  const task = TASKS.find((t) => t.id === id);
  if (!task) throw new Error("Tarefa desconhecida.");
  return task;
}
