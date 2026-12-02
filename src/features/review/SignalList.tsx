/** Signals for and against, with the same weight on screen, and what they add up to. */
import { Link } from "react-router";
import { Paperclip } from "lucide-react";
import { evidenceHref } from "@/app/links";
import { textLink } from "@/features/entities/profile/parts";
import { cn } from "@/lib/utils";
import { assess, signalBits, signalStrength, type PairView, type Signal } from "@/repo/matches";
import { STRENGTH_LABEL, bitsText, probabilityText, signalLabel } from "./identity";

function SignalItem({ signal, evidenceTitle }: { signal: Signal; evidenceTitle: string | undefined }) {
  return (
    <li className="border-b border-border/60 py-1.5 last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="min-w-0 flex-1 text-sm break-words">{signalLabel(signal.signal)}</span>
        <span className="tabular text-2xs text-muted-foreground">
          {STRENGTH_LABEL[signalStrength(signal)]} · {bitsText(signalBits(signal))}
        </span>
      </div>
      {signal.detail && (
        <p className="selectable text-xs break-words whitespace-pre-wrap text-muted-foreground">{signal.detail}</p>
      )}
      {signal.evidence_id && evidenceTitle != null && (
        <Link
          to={evidenceHref(signal.evidence_id)}
          className={cn(textLink, "mt-0.5 inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground")}
        >
          <Paperclip className="size-3 shrink-0" />
          <span className="truncate">{evidenceTitle}</span>
        </Link>
      )}
    </li>
  );
}

function SignalColumn({ title, signals, pair }: { title: string; signals: Signal[]; pair: PairView }) {
  return (
    <section className="min-w-0">
      <h4 className="flex items-baseline gap-2 border-b border-border pb-1 text-xs font-medium text-muted-foreground">
        {title} <span className="tabular text-faint-foreground">{signals.length}</span>
      </h4>
      {signals.length === 0 ? (
        <p className="py-1.5 text-xs text-faint-foreground">Nenhum sinal.</p>
      ) : (
        <ul>
          {signals.map((s, i) => (
            <SignalItem key={i} signal={s} evidenceTitle={pair.cited.find((e) => e.id === s.evidence_id)?.title} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function SignalList({ pair }: { pair: PairView }) {
  const { bits, probability } = assess(pair.signals);
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-x-6 gap-y-3 @min-[480px]:grid-cols-2">
        <SignalColumn title="A favor" signals={pair.signals.filter((s) => s.direction === "for")} pair={pair} />
        <SignalColumn title="Contra" signals={pair.signals.filter((s) => s.direction === "against")} pair={pair} />
      </div>
      <p className="tabular text-xs text-muted-foreground">
        Soma: {bitsText(bits)}. Probabilidade {probabilityText(probability)}, partindo de chances iguais. Um nome de
        usuário igual conta sempre como sinal fraco.
      </p>
    </div>
  );
}
