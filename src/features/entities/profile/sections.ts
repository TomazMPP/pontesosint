/** Which tabs a profile has and which statements go in each part of them. Pure. */
import { relationLabel, type EntityType } from "@/domain/model";
import type { ProfileDialog } from "./context";
import type { Direction, Statement } from "./statement";

export type TabId =
  | "summary"
  | "identities"
  | "networks"
  | "interests"
  | "timeline"
  | "relations"
  | "notes"
  | "hypotheses"
  | "evidence"
  | "history";

interface TabDef {
  id: TabId;
  label: string;
  /** Types it makes sense for. Default: all. */
  types?: EntityType[];
}

const TABS: TabDef[] = [
  { id: "summary", label: "Resumo" },
  { id: "identities", label: "Identidades", types: ["person", "organization", "account"] },
  { id: "networks", label: "Redes", types: ["person", "organization", "account", "event"] },
  { id: "interests", label: "Interesses", types: ["person", "organization", "account"] },
  { id: "timeline", label: "Linha do tempo" },
  { id: "relations", label: "Relações" },
  { id: "notes", label: "Notas" },
  { id: "hypotheses", label: "Hipóteses" },
  { id: "evidence", label: "Evidências" },
  { id: "history", label: "Histórico" },
];

export const tabsFor = (type: EntityType): TabDef[] => TABS.filter((t) => !t.types || t.types.includes(type));

// ---------------------------------------------------------------- identities

interface IdentityDef {
  title: string;
  /** What the section keeps, for when it has nothing. */
  empty: string;
  add: ProfileDialog;
  match: (s: Statement) => boolean;
  /** Types it is always shown for; for the others, only when it has something. */
  types: EntityType[];
}

const hasProp =
  (...props: string[]) =>
  (s: Statement) =>
    s.kind === "attribute" && props.includes(s.row.prop);

const isRelation =
  (direction: Direction, ...types: string[]) =>
  (s: Statement) =>
    s.kind === "relation" && s.row.direction === direction && types.includes(s.row.type);

const IDENTITIES: IdentityDef[] = [
  {
    title: "Nomes e apelidos",
    empty: "Nomes, apelidos e nomes de usuário com que este registro aparece.",
    add: { kind: "attribute", prop: "alias" },
    match: hasProp("full_name", "alias", "display_name", "username"),
    types: ["person", "organization", "account"],
  },
  {
    title: "Contas",
    empty: "Contas em plataformas, com handle, URL e situação.",
    add: { kind: "account" },
    match: isRelation("out", "owns_account"),
    types: ["person", "organization"],
  },
  {
    title: "Titulares",
    empty: "Pessoas e organizações a quem a conta é atribuída.",
    add: { kind: "relation" },
    match: isRelation("in", "owns_account"),
    types: ["account"],
  },
  {
    title: "E-mails, telefones e domínios",
    empty: "Contatos e domínios ligados a este registro.",
    add: { kind: "relation" },
    match: isRelation("out", "uses_email", "uses_phone", "owns_domain"),
    types: ["person", "organization"],
  },
  {
    title: "Identificadores de plataforma",
    empty: "IDs internos e hashes de avatar, que mudam menos que o nome de usuário.",
    add: { kind: "attribute", prop: "platform_id" },
    match: hasProp("platform_id", "avatar_hash"),
    types: ["account"],
  },
  {
    title: "Nascimento",
    empty: "Data de nascimento, completa ou só o ano.",
    add: { kind: "attribute", prop: "birth_date" },
    match: hasProp("birth_date"),
    types: ["person"],
  },
  {
    title: "Criação e situação",
    empty: "Quando a conta foi criada e se está ativa, privada ou suspensa.",
    add: { kind: "attribute", prop: "account_status" },
    match: hasProp("created_on", "account_status"),
    types: ["account"],
  },
];

type IdentitySection =Pick<IdentityDef, "title" | "empty" | "add"> & { statements: Statement[] };

/** Everything that identifies the entity, by kind of identifier. */
export function identitySections(type: EntityType, statements: Statement[]): IdentitySection[] {
  return IDENTITIES.flatMap(({ match, types, ...def }) => {
    const matching = statements.filter(match);
    return types.includes(type) || matching.length > 0 ? [{ ...def, statements: matching }] : [];
  });
}

// ------------------------------------------------------------------ networks

/** Relations with people and organisations; between accounts too, when the entity is one. */
export function networkStatements(type: EntityType, statements: Statement[]): Statement[] {
  const ends: EntityType[] = type === "account" ? ["person", "organization", "account"] : ["person", "organization"];
  return statements.filter((s) => s.kind === "relation" && ends.includes(s.row.other_type));
}

/** Relations that read the same from this entity, in the order they first appear. */
export function groupByRelation(statements: Statement[]): { title: string; statements: Statement[] }[] {
  const groups = new Map<string, Statement[]>();
  for (const s of statements) {
    if (s.kind !== "relation") continue;
    const title = relationLabel(s.row.type, s.row.direction === "in");
    const group = groups.get(title);
    if (group) group.push(s);
    else groups.set(title, [s]);
  }
  return [...groups].map(([title, list]) => ({ title, statements: list }));
}

export const interestStatements = (statements: Statement[]) => statements.filter(hasProp("interest"));
