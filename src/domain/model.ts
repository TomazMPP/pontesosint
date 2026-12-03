/**
 * Domain model: row types mirroring the schema plus the controlled
 * vocabularies (entity types, statuses, relation types, attribute props).
 */
import type { AgentRunStatus } from "@/repo/agent";
import type { ApprovalStatus } from "@/repo/approvals";
import type { Origin, ReviewState } from "@/repo/core";
import type { ReportStatus } from "@/repo/reports";
import type { RunStatus, Triage } from "@/repo/tools";

// ------------------------------------------------------------------ vocabularies

export const ENTITY_TYPES = [
  "person",
  "account",
  "organization",
  "email",
  "phone",
  "domain",
  "url",
  "location",
  "event",
  "document",
  "image",
  "other",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const ENTITY_TYPE_LABEL: Record<EntityType, string> = {
  person: "Pessoa",
  account: "Conta",
  organization: "Organização",
  email: "E-mail",
  phone: "Telefone",
  domain: "Domínio",
  url: "URL",
  location: "Local",
  event: "Evento",
  document: "Documento",
  image: "Imagem",
  other: "Outro",
};

export const ENTITY_TYPE_PLURAL: Record<EntityType, string> = {
  person: "Pessoas",
  account: "Contas",
  organization: "Organizações",
  email: "E-mails",
  phone: "Telefones",
  domain: "Domínios",
  url: "URLs",
  location: "Locais",
  event: "Eventos",
  document: "Documentos",
  image: "Imagens",
  other: "Outros",
};

/** Epistemic status of a statement. Only a human can assert `fact`. */
export const STATUSES = ["fact", "claim", "inference", "hypothesis"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  fact: "Fato",
  claim: "Alegação",
  inference: "Inferência",
  hypothesis: "Hipótese",
};

export const STATUS_HINT: Record<Status, string> = {
  fact: "Verificado por você com evidência",
  claim: "Afirmado por uma fonte, não verificado",
  inference: "Deduzido de outros dados",
  hypothesis: "Suposição a confirmar",
};

/** Who wrote a row, as the screens name it. Reports derive their wording from it. */
export const ORIGIN_LABEL: Record<Origin, string> = {
  user: "Você",
  agent: "Agente",
  tool: "Ferramenta",
  import: "Importado",
};

/** Review state of one row, as the screens name it. */
export const REVIEW_LABEL: Record<ReviewState, string> = {
  pending: "Aguardando revisão",
  accepted: "Aceito",
  rejected: "Rejeitado",
};

/** Admiralty code: source reliability (A–F) and information credibility (1–6). */
export const RELIABILITY = ["A", "B", "C", "D", "E", "F"] as const;
export type Reliability = (typeof RELIABILITY)[number];
export const RELIABILITY_LABEL: Record<Reliability, string> = {
  A: "A · Totalmente confiável",
  B: "B · Geralmente confiável",
  C: "C · Razoavelmente confiável",
  D: "D · Geralmente não confiável",
  E: "E · Não confiável",
  F: "F · Não é possível avaliar",
};
export const CREDIBILITY_LABEL: Record<number, string> = {
  1: "1 · Confirmada por outras fontes",
  2: "2 · Provavelmente verdadeira",
  3: "3 · Possivelmente verdadeira",
  4: "4 · Duvidosa",
  5: "5 · Improvável",
  6: "6 · Não é possível avaliar",
};

export interface RelationTypeDef {
  type: string;
  label: string;
  /** How the relation reads from the target's side. */
  inverse: string;
  from?: EntityType[];
  to?: EntityType[];
}

export const RELATION_TYPES: RelationTypeDef[] = [
  { type: "owns_account", label: "possui a conta", inverse: "pertence a", from: ["person", "organization"], to: ["account"] },
  { type: "uses_email", label: "usa o e-mail", inverse: "é usado por", to: ["email"] },
  { type: "uses_phone", label: "usa o telefone", inverse: "é usado por", to: ["phone"] },
  { type: "owns_domain", label: "controla o domínio", inverse: "é controlado por", to: ["domain"] },
  { type: "links_to", label: "aponta para", inverse: "é apontado por" },
  { type: "knows", label: "conhece", inverse: "conhece", from: ["person"], to: ["person"] },
  { type: "family_of", label: "é familiar de", inverse: "é familiar de", from: ["person"], to: ["person"] },
  { type: "partner_of", label: "é parceiro(a) de", inverse: "é parceiro(a) de", from: ["person"], to: ["person"] },
  { type: "works_at", label: "trabalha em", inverse: "emprega", from: ["person"], to: ["organization"] },
  { type: "member_of", label: "é membro de", inverse: "tem como membro", to: ["organization"] },
  { type: "studied_at", label: "estudou em", inverse: "teve como aluno(a)", from: ["person"], to: ["organization"] },
  { type: "located_in", label: "está em", inverse: "contém", to: ["location"] },
  { type: "lives_in", label: "mora em", inverse: "é residência de", from: ["person"], to: ["location"] },
  { type: "attended", label: "participou de", inverse: "teve a participação de", to: ["event"] },
  { type: "follows", label: "segue", inverse: "é seguido por", from: ["account"], to: ["account"] },
  { type: "mentions", label: "menciona", inverse: "é mencionado por" },
  { type: "appears_in", label: "aparece em", inverse: "mostra", to: ["image", "document"] },
  { type: "authored", label: "é autor de", inverse: "foi escrito por", to: ["document"] },
  { type: "associated_with", label: "está associado a", inverse: "está associado a" },
];

export const RELATION_TYPE_MAP = new Map(RELATION_TYPES.map((r) => [r.type, r]));

export function relationLabel(type: string, fromTargetSide = false): string {
  const def = RELATION_TYPE_MAP.get(type);
  if (!def) return type.replaceAll("_", " ");
  return fromTargetSide ? def.inverse : def.label;
}

export interface AttributePropDef {
  prop: string;
  label: string;
  /** Rendered with the date picker / timeline. */
  temporal?: boolean;
  types?: EntityType[];
}

export const ATTRIBUTE_PROPS: AttributePropDef[] = [
  { prop: "full_name", label: "Nome completo", types: ["person"] },
  { prop: "alias", label: "Apelido / alias" },
  { prop: "birth_date", label: "Data de nascimento", temporal: true, types: ["person"] },
  { prop: "nationality", label: "Nacionalidade", types: ["person"] },
  { prop: "location", label: "Localização" },
  { prop: "occupation", label: "Ocupação", types: ["person"] },
  { prop: "employer", label: "Empregador", types: ["person"] },
  { prop: "education", label: "Formação", types: ["person"] },
  { prop: "language", label: "Idioma" },
  { prop: "interest", label: "Interesse" },
  { prop: "bio", label: "Bio" },
  { prop: "username", label: "Nome de usuário", types: ["account"] },
  { prop: "display_name", label: "Nome de exibição", types: ["account"] },
  { prop: "platform_id", label: "ID na plataforma", types: ["account"] },
  { prop: "created_on", label: "Criada em", temporal: true, types: ["account", "domain", "email"] },
  { prop: "account_status", label: "Situação da conta", types: ["account"] },
  { prop: "website", label: "Site" },
  { prop: "avatar_hash", label: "Hash do avatar", types: ["account"] },
  { prop: "description", label: "Descrição" },
  { prop: "event_date", label: "Data do evento", temporal: true, types: ["event"] },
  { prop: "address", label: "Endereço", types: ["location", "organization"] },
  { prop: "registrar", label: "Registrador", types: ["domain"] },
];

export const ATTRIBUTE_PROP_MAP = new Map(ATTRIBUTE_PROPS.map((p) => [p.prop, p]));

export function propLabel(prop: string): string {
  return ATTRIBUTE_PROP_MAP.get(prop)?.label ?? prop.replaceAll("_", " ");
}

export const PLATFORMS = [
  "instagram",
  "x",
  "facebook",
  "tiktok",
  "youtube",
  "linkedin",
  "github",
  "gitlab",
  "reddit",
  "telegram",
  "discord",
  "twitch",
  "mastodon",
  "bluesky",
  "threads",
  "pinterest",
  "medium",
  "substack",
  "steam",
  "spotify",
  "other",
] as const;

const PLATFORM_NAMES: Record<string, string> = {
  instagram: "Instagram", x: "X", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube",
  linkedin: "LinkedIn", github: "GitHub", gitlab: "GitLab", reddit: "Reddit", telegram: "Telegram",
  discord: "Discord", twitch: "Twitch", mastodon: "Mastodon", bluesky: "Bluesky", threads: "Threads",
  pinterest: "Pinterest", medium: "Medium", substack: "Substack", steam: "Steam", spotify: "Spotify",
  other: "Outra",
};

/** Display name for a platform id; unknown ids pass through unchanged. */
export function platformLabel(platform: string): string {
  return PLATFORM_NAMES[platform.toLowerCase()] ?? platform;
}

/**
 * Name of an entity on screen. Two accounts often share a handle, so an
 * account also says its platform: "@ana (GitHub)". A label that already
 * names the platform, or a platform of "other", stays as it is.
 */
export function entityName(entity: { type: string; label: string; data?: { platform?: unknown } | null }): string {
  if (entity.type !== "account") return entity.label;
  const id = typeof entity.data?.platform === "string" ? entity.data.platform.trim() : "";
  if (!id || id.toLowerCase() === "other") return entity.label;
  const platform = platformLabel(id);
  if (entity.label.toLowerCase().includes(platform.toLowerCase())) return entity.label;
  return `${entity.label} (${platform})`;
}

// ------------------------------------------------------------------ rows

export const INVESTIGATION_STATUSES = ["active", "paused", "closed", "archived"] as const;
export type InvestigationStatus = (typeof INVESTIGATION_STATUSES)[number];
export const INVESTIGATION_STATUS_LABEL: Record<InvestigationStatus, string> = {
  active: "Ativa",
  paused: "Pausada",
  closed: "Encerrada",
  archived: "Arquivada",
};

/**
 * Statuses of an open investigation: the sidebar offers it as the workspace,
 * and the agent acts in it. Deleted ones are never open.
 */
export const OPEN_INVESTIGATION_STATUSES: readonly InvestigationStatus[] = ["active", "paused"];

export const isOpenStatus = (status: string): boolean => (OPEN_INVESTIGATION_STATUSES as readonly string[]).includes(status);

/** Active or paused, and not deleted. */
export const isOpenInvestigation = (row: { status: string; deleted_at: string | null }): boolean =>
  row.deleted_at == null && isOpenStatus(row.status);

export const MEMBER_ROLES = ["subject", "related", "reference"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export const MEMBER_ROLE_LABEL: Record<MemberRole, string> = {
  subject: "Alvo",
  related: "Relacionado",
  reference: "Referência",
};

export interface Investigation {
  id: string;
  title: string;
  purpose: string | null;
  summary: string | null;
  status: InvestigationStatus;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export const ACCOUNT_STATUSES = ["active", "deleted", "suspended", "private", "unknown"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export const ACCOUNT_STATUS_LABEL: Record<AccountStatus, string> = {
  active: "Ativa",
  deleted: "Excluída",
  suspended: "Suspensa",
  private: "Privada",
  unknown: "Desconhecida",
};

/** Type-specific identifying fields kept in `entity.data`. */
export interface AccountData {
  platform?: string;
  handle?: string;
  url?: string;
  platform_id?: string;
  /** Scheme of `platform_id`, `kind` or `kind@host` (see domain/platform-id). Absent: told from the id. */
  id_scheme?: string;
  display_name?: string;
  status?: AccountStatus;
}
export interface EntityData extends AccountData {
  address?: string;
  number?: string;
  name?: string;
  lat?: number;
  lon?: number;
  date?: string;
  evidence_id?: string;
  [k: string]: unknown;
}

export interface Entity {
  id: string;
  type: EntityType;
  label: string;
  dedupe_key: string | null;
  summary: string | null;
  data: EntityData;
  origin: Origin;
  origin_ref: string | null;
  review_state: ReviewState;
  canonical_id: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
}

export interface StatementBase {
  id: string;
  status: Status;
  confidence: number | null;
  credibility: number | null;
  valid_from: string | null;
  valid_to: string | null;
  investigation_id: string | null;
  qualifiers: Record<string, unknown>;
  origin: Origin;
  origin_ref: string | null;
  review_state: ReviewState;
  created_at: string;
  updated_at: string;
  updated_by: string;
  retracted_at: string | null;
  retraction_reason: string | null;
}

export interface Attribute extends StatementBase {
  entity_id: string;
  prop: string;
  value: string;
  value_norm: string | null;
  rank: "preferred" | "normal" | "deprecated";
}

export interface Relation extends StatementBase {
  source_id: string;
  target_id: string;
  type: string;
  label: string | null;
}

export const EVIDENCE_KINDS = [
  "webpage",
  "screenshot",
  "document",
  "image",
  "tool_output",
  "api_response",
  "text",
  "other",
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export const EVIDENCE_KIND_LABEL: Record<EvidenceKind, string> = {
  webpage: "Página web",
  screenshot: "Captura de tela",
  document: "Documento",
  image: "Imagem",
  tool_output: "Saída de ferramenta",
  api_response: "Resposta de API",
  text: "Texto",
  other: "Outro",
};

export interface Evidence {
  id: string;
  kind: EvidenceKind;
  title: string;
  url: string | null;
  final_url: string | null;
  source_id: string | null;
  collected_at: string;
  published_at: string | null;
  collector: string;
  tool: string | null;
  tool_version: string | null;
  sha256: string | null;
  mime: string | null;
  size: number | null;
  filename: string | null;
  content_text: string | null;
  description: string | null;
  origin: Origin;
  origin_ref: string | null;
  derived_from: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
}

export type CitationTarget = "attribute" | "relation" | "note" | "entity" | "match";
export const STANCES = ["supports", "contradicts", "context"] as const;
export type Stance = (typeof STANCES)[number];
export const STANCE_LABEL: Record<Stance, string> = {
  supports: "Apoia",
  contradicts: "Contradiz",
  context: "Contexto",
};

export interface Citation {
  id: string;
  evidence_id: string;
  target_type: CitationTarget;
  target_id: string;
  stance: Stance;
  locator: string | null;
  quote: string | null;
  created_at: string;
  created_by: string;
}

export const NOTE_KINDS = ["note", "observation", "hypothesis", "conclusion"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export const NOTE_KIND_LABEL: Record<NoteKind, string> = {
  note: "Nota",
  observation: "Observação",
  hypothesis: "Hipótese",
  conclusion: "Conclusão",
};
export type HypothesisState = "open" | "supported" | "refuted" | "inconclusive";
export const HYPOTHESIS_STATE_LABEL: Record<HypothesisState, string> = {
  open: "Em aberto",
  supported: "Sustentada",
  refuted: "Refutada",
  inconclusive: "Inconclusiva",
};

export interface Note {
  id: string;
  investigation_id: string | null;
  kind: NoteKind;
  title: string | null;
  body: string;
  hypothesis_state: HypothesisState | null;
  confidence: number | null;
  origin: Origin;
  origin_ref: string | null;
  review_state: ReviewState;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
}

export interface Source {
  id: string;
  name: string;
  kind: "website" | "platform" | "tool" | "api" | "document" | "person" | "other";
  domain: string | null;
  reliability: Reliability;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** Identity resolution: how strong the case for "same person" is. */
export const MATCH_TIERS = ["verified", "probable", "possible"] as const;
export type MatchTier = (typeof MATCH_TIERS)[number];
export const MATCH_TIER_LABEL: Record<MatchTier, string> = {
  verified: "Verificada",
  probable: "Provável",
  possible: "Possível",
};

export const JUDGEMENTS = ["pending", "positive", "negative", "unsure"] as const;
export type Judgement = (typeof JUDGEMENTS)[number];
export const JUDGEMENT_LABEL: Record<Judgement, string> = {
  pending: "A decidir",
  positive: "Mesma identidade",
  negative: "Identidades diferentes",
  unsure: "Inconclusivo",
};

// ------------------------------------------------------------------ agent, tools and reports

/** Status words shared by the screens and the audit trail. */
export const AGENT_RUN_STATUS_LABEL: Record<AgentRunStatus, string> = {
  running: "Em andamento",
  waiting_approval: "Esperando aprovação",
  completed: "Concluída",
  failed: "Falhou",
  cancelled: "Cancelada",
  limit_reached: "Limite atingido",
};

export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, string> = {
  pending: "Pendente",
  approved: "Aprovado",
  rejected: "Rejeitado",
  expired: "Expirado",
};

export const TOOL_RUN_STATUS_LABEL: Record<RunStatus, string> = {
  queued: "Na fila",
  running: "Em andamento",
  completed: "Concluída",
  failed: "Falhou",
  cancelled: "Interrompida",
};

/** What a person made of one answer of a tool run. */
export const TRIAGE_LABEL: Record<Triage, string> = {
  new: "Por triar",
  accepted: "Aceito",
  dismissed: "Descartado",
};

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  draft: "Rascunho",
  final: "Final",
};

/** Who wrote a row, for people to read. */
const TOOL_LABEL: Record<string, string> = { wmn: "Busca de nome de usuário" };

export const toolLabel = (tool: string) => TOOL_LABEL[tool] ?? tool;

export function actorLabel(actor: string): string {
  if (actor === "user") return "Você";
  if (actor === "system") return "Sistema";
  if (actor.startsWith("agent")) return "Agente";
  if (actor.startsWith("tool")) return "Ferramenta";
  return actor;
}

export interface AuditEntry {
  id: number;
  ts: string;
  actor: string;
  action: string;
  tbl: string;
  row_id: string;
  before: string | null;
  after: string | null;
  reason: string | null;
}
