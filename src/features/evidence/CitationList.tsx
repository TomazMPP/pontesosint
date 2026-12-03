/** Evidence that supports, contradicts or gives context to a claim, and the action to cite more. */
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { Link } from "react-router";
import { Quote, X } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { evidenceHref } from "@/app/links";
import { actorLabel, EVIDENCE_KIND_LABEL, STANCE_LABEL, STANCES, type CitationTarget, type Stance } from "@/domain/model";
import { citationsFor, cite, EVIDENCE_TABLES, uncite, type CitationView } from "@/repo/evidence";
import { userCtx } from "@/lib/db";
import { confirmAction, quote } from "@/lib/confirm";
import { formatDate } from "@/lib/utils";
import { EvidencePicker, type PickedEvidence } from "@/components/domain/evidence-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Tip } from "@/components/ui/tooltip";

export interface CitationListProps {
  targetType: CitationTarget;
  targetId: string;
  /** The record is deleted: citations are shown, not changed. */
  readOnly?: boolean;
}

const TABLES = [...EVIDENCE_TABLES, "citation", "source"];
const STANCE_OPTIONS = STANCES.map((value) => ({ value, label: STANCE_LABEL[value] }));

function CitationRow({ citation: c, readOnly }: { citation: CitationView; readOnly: boolean }) {
  const remove = useAction(
    async () => {
      const ok = await confirmAction(
        "Remover citação",
        `Remover a citação de “${quote(c.evidence_title)}”? A evidência continua guardada e a remoção fica no histórico.`,
        "Remover",
      );
      if (ok) await uncite(userCtx(), c.id);
    },
    { error: "Não foi possível remover. A citação continua." },
  );
  const meta = [
    EVIDENCE_KIND_LABEL[c.evidence_kind],
    `coletada em ${formatDate(c.evidence_collected_at)}`,
    c.source_reliability && `fonte ${c.source_reliability}`,
    c.locator,
    c.created_by !== "user" && `citada por: ${actorLabel(c.created_by)}`,
    c.evidence_deleted_at && "evidência excluída",
  ].filter(Boolean);
  return (
    <li className="group/citation flex items-start gap-1">
      <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
        <Link
          to={evidenceHref(c.evidence_id)}
          className="self-start rounded-sm text-sm break-words underline-offset-4 outline-none hover:underline focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
        >
          {c.evidence_title}
        </Link>
        {c.quote && (
          <blockquote className="selectable border-l border-border-strong pl-2 text-sm break-words whitespace-pre-wrap text-muted-foreground">
            {c.quote}
          </blockquote>
        )}
        <p className="text-xs break-words text-faint-foreground">{meta.join(" · ")}</p>
      </div>
      {!readOnly && (
        <Tip content="Remover citação">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Remover a citação de ${c.evidence_title}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate(undefined)}
          >
            <X />
          </Button>
        </Tip>
      )}
    </li>
  );
}

function CiteForm({ targetType, targetId, onDone }: CitationListProps & { onDone: () => void }) {
  const [picked, setPicked] = useState<PickedEvidence[]>([]);
  const [stance, setStance] = useState<Stance>("supports");
  const [quote, setQuote] = useState("");
  const [locator, setLocator] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (picked.length === 0) {
      setError("Escolha a evidência que você quer citar.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await cite(userCtx(), { evidenceId: picked[0].id, targetType, targetId, stance, quote, locator });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    e.currentTarget.requestSubmit();
  };

  return (
    <form className="contents" onSubmit={(e) => void submit(e)} onKeyDown={onKeyDown}>
      <DialogHeader>
        <DialogTitle>Citar evidência</DialogTitle>
        <DialogDescription>Diga o que a evidência faz por esta afirmação e onde isso aparece nela.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        <Field label="Evidência">
          <EvidencePicker value={picked} onChange={setPicked} max={1} />
        </Field>
        <Field label="Posição">
          <Select value={stance} onValueChange={setStance} options={STANCE_OPTIONS} />
        </Field>
        <Field label="Trecho" hint="Copie como está na fonte">
          <Textarea value={quote} onChange={(e) => setQuote(e.target.value)} />
        </Field>
        <Field label="Onde aparece" hint="Página, linha, minuto ou seção">
          <Input value={locator} onChange={(e) => setLocator(e.target.value)} />
        </Field>
      </DialogBody>
      <DialogFooter>
        {error && (
          <p role="alert" className="mr-auto min-w-0 text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
        <Button type="submit" variant="default" disabled={busy}>
          Citar
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CitationList({ targetType, targetId, readOnly = false }: CitationListProps) {
  const [citing, setCiting] = useState(false);
  const { data, error } = useDb(
    ["citations", targetType, targetId],
    (db) => citationsFor(db, targetType, [targetId]),
    TABLES,
  );
  return (
    <div className="flex min-w-0 flex-col gap-2 py-2">
      {error && (
        <p className="text-sm text-destructive">Não foi possível ler as citações. Nada foi alterado. {error.message}</p>
      )}
      {data?.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma evidência citada.</p>}
      {STANCES.map((stance) => {
        const rows = data?.filter((c) => c.stance === stance) ?? [];
        return (
          rows.length > 0 && (
            <div key={stance}>
              <h4 className="text-xs font-medium text-muted-foreground">
                {STANCE_LABEL[stance]} <span className="tabular text-faint-foreground">{rows.length}</span>
              </h4>
              <ul className="flex flex-col">
                {rows.map((c) => (
                  <CitationRow key={c.id} citation={c} readOnly={readOnly} />
                ))}
              </ul>
            </div>
          )
        );
      })}
      {!readOnly && (
        <Button size="xs" className="self-start" onClick={() => setCiting(true)}>
          <Quote /> Citar
        </Button>
      )}
      <Dialog open={citing} onOpenChange={setCiting}>
        <DialogContent size="sm">
          <CiteForm targetType={targetType} targetId={targetId} onDone={() => setCiting(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
