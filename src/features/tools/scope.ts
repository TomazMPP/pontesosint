/** What a new search covers, worked out before any request. */
import type { WmnInfo } from "@/lib/ipc";
import type { NewWmnRun } from "@/repo/tools";
import { usernameProblem } from "@/domain/wmn";
import { detailText, quantity } from "./results";

const CATEGORY_LABEL: Record<string, string> = {
  archived: "Arquivos",
  art: "Arte",
  blog: "Blogs",
  business: "Negócios",
  coding: "Programação",
  dating: "Namoro",
  finance: "Finanças",
  gaming: "Jogos",
  health: "Saúde",
  hobby: "Passatempos",
  images: "Imagens",
  misc: "Diversos",
  music: "Música",
  news: "Notícias",
  political: "Política",
  search: "Busca",
  shopping: "Compras",
  social: "Redes sociais",
  tech: "Tecnologia",
  video: "Vídeo",
  "xx NSFW xx": "Adulto",
};

export const categoryLabel = (name: string) => CATEGORY_LABEL[name] ?? name;

export interface SearchDraft {
  username: string;
  /** `null` means every category but the adult one, which `nsfw` decides. */
  categories: ReadonlySet<string> | null;
  nsfw: boolean;
}

export const EMPTY_DRAFT: SearchDraft = { username: "", categories: null, nsfw: false };

type Categories = WmnInfo["categories"];

/** Categories the person picks from; the adult one has its own switch. */
export const openCategories = (categories: Categories) => categories.filter((c) => !c.nsfw);

const covers = (draft: SearchDraft, c: Categories[number]) =>
  c.nsfw ? draft.nsfw : (draft.categories?.has(c.name) ?? true);

/** Sites in the scope. Some may still be left out because the name does not fit them. */
export function sitesInScope(categories: Categories, draft: SearchDraft): number {
  return categories.reduce((n, c) => (covers(draft, c) ? n + c.sites : n), 0);
}

/** Sites the app never queries, whatever the name, and why. */
export function leftOutText({ disabled }: WmnInfo): string {
  const reasons = Object.entries(disabled).sort((a, b) => b[1] - a[1]);
  const total = reasons.reduce((n, [, sites]) => n + sites, 0);
  const why = reasons.map(([reason, sites]) => `${detailText(reason)?.toLowerCase()} (${sites})`);
  return `${quantity(total, "site", "sites")}: ${why.join(", ")}.`;
}

export function toggleCategory(categories: Categories, draft: SearchDraft, name: string): SearchDraft {
  const names = openCategories(categories).map((c) => c.name);
  const next = new Set(draft.categories ?? names);
  if (!next.delete(name)) next.add(name);
  return { ...draft, categories: next.size === names.length ? null : next };
}

export function draftProblems(categories: Categories, draft: SearchDraft) {
  return {
    username: usernameProblem(draft.username.trim()),
    scope: sitesInScope(categories, draft) === 0 ? "Escolha ao menos uma categoria." : null,
  };
}

/** The run to open. With a category filter, the adult category has to be in it too. */
export function toRun(info: WmnInfo, draft: SearchDraft, investigationId: string | null): NewWmnRun {
  const inScope = info.categories.filter((c) => covers(draft, c)).map((c) => c.name);
  return {
    username: draft.username.trim(),
    categories: draft.categories ? inScope : null,
    nsfw: draft.nsfw,
    investigationId,
    info,
  };
}

/** The category filter of a run in words. */
export function categoriesText(categories: readonly string[] | null): string {
  return categories ? categories.map(categoryLabel).join(", ") : "Todas";
}
