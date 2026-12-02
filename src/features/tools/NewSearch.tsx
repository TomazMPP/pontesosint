/** New search, in two steps: what to ask, then what that means before any request. */
import { useState } from "react";
import { useNavigate } from "react-router";
import { toolRunHref } from "@/app/links";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import type { Investigation } from "@/domain/model";
import type { WmnInfo } from "@/lib/ipc";
import { getInvestigation, INVESTIGATION_TABLES } from "@/repo/investigations";
import { quantity } from "./results";
import { useScan } from "./scan";
import {
  categoryLabel,
  draftProblems,
  EMPTY_DRAFT,
  openCategories,
  sitesInScope,
  toggleCategory,
  toRun,
  type SearchDraft,
} from "./scope";
import { SearchScope } from "./SearchScope";

function CheckRow({
  checked,
  onChange,
  label,
  note,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  note?: number;
}) {
  return (
    <label className="flex h-7 min-w-0 items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={onChange} className="shrink-0 accent-foreground" />
      <span className="truncate">{label}</span>
      {note != null && <span className="tabular text-xs text-faint-foreground">{note}</span>}
    </label>
  );
}

function SearchForm({
  info,
  draft,
  onDraft,
  investigation,
  linked,
  onLinked,
  onCancel,
  onContinue,
}: {
  info: WmnInfo;
  draft: SearchDraft;
  onDraft: (draft: SearchDraft) => void;
  investigation: Investigation | null;
  linked: boolean;
  onLinked: (linked: boolean) => void;
  onCancel: () => void;
  onContinue: () => void;
}) {
  const [tried, setTried] = useState(false);
  const { categories } = info;
  const problems = draftProblems(categories, draft);
  const adultSites = categories.reduce((n, c) => (c.nsfw ? n + c.sites : n), 0);
  const showNameProblem = tried || draft.username !== "";

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!problems.username && !problems.scope) onContinue();
      }}
    >
      <DialogHeader>
        <DialogTitle>Buscar nome de usuário</DialogTitle>
        <DialogDescription>Verifica em quais sites existe um perfil público com este nome.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <Field
          label="Nome de usuário"
          hint="Sem o @ do início."
          error={showNameProblem ? problems.username : undefined}
        >
          <Input
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            maxLength={64}
            value={draft.username}
            onChange={(e) => onDraft({ ...draft, username: e.target.value })}
            className="font-mono"
          />
        </Field>

        <fieldset>
          <legend className="text-xs font-medium text-muted-foreground">Categorias</legend>
          <CheckRow
            label="Todas"
            checked={draft.categories == null}
            onChange={() => onDraft({ ...draft, categories: draft.categories == null ? new Set() : null })}
          />
          <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
            {openCategories(categories).map((c) => (
              <CheckRow
                key={c.name}
                label={categoryLabel(c.name)}
                note={c.sites}
                checked={draft.categories?.has(c.name) ?? true}
                onChange={() => onDraft(toggleCategory(categories, draft, c.name))}
              />
            ))}
          </div>
          {tried && problems.scope && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {problems.scope}
            </p>
          )}
        </fieldset>

        <div>
          <CheckRow
            label="Incluir sites adultos"
            note={adultSites}
            checked={draft.nsfw}
            onChange={() => onDraft({ ...draft, nsfw: !draft.nsfw })}
          />
          {investigation && (
            <CheckRow
              label={`Guardar na investigação ${investigation.title}`}
              checked={linked}
              onChange={() => onLinked(!linked)}
            />
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <span className="tabular mr-auto text-xs text-muted-foreground">
          até {quantity(sitesInScope(categories, draft), "site", "sites")}
        </span>
        <Button variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" variant="default">
          Continuar
        </Button>
      </DialogFooter>
    </form>
  );
}

function Steps({ info, onClose }: { info: WmnInfo; onClose: () => void }) {
  const navigate = useNavigate();
  const activeId = useUi((s) => s.investigationId);
  const { data } = useDb(
    ["tool-investigation", activeId],
    (db) => getInvestigation(db, activeId ?? ""),
    INVESTIGATION_TABLES,
    { enabled: activeId != null },
  );
  const active = data && !data.deleted_at ? data : null;

  const [draft, setDraft] = useState<SearchDraft>(EMPTY_DRAFT);
  const [linked, setLinked] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const investigation = linked ? active : null;

  const startScan = useScan((s) => s.start);
  const start = useAction(() => startScan(toRun(info, draft, investigation?.id ?? null)), {
    error: "Não foi possível começar a busca",
  });

  if (confirming) {
    return (
      <SearchScope
        info={info}
        draft={draft}
        investigation={investigation}
        pending={start.isPending}
        onBack={() => setConfirming(false)}
        onConfirm={() =>
          start.mutate(undefined, {
            onSuccess: (run) => {
              onClose();
              void navigate(toolRunHref(run.id));
            },
          })
        }
      />
    );
  }
  return (
    <SearchForm
      info={info}
      draft={draft}
      onDraft={setDraft}
      investigation={active}
      linked={linked}
      onLinked={setLinked}
      onCancel={onClose}
      onContinue={() => setConfirming(true)}
    />
  );
}

export function NewSearchDialog({ info, open, onClose }: { info: WmnInfo; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        {/* Unmounts with the dialog, so each search starts empty. */}
        <Steps info={info} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
