/**
 * What a drawn line means: a relation in the base, never as a fact, or only an
 * annotation of this canvas.
 */
import { useState, type FormEvent } from "react";
import { ArrowLeftRight } from "lucide-react";
import type { XYPosition } from "@xyflow/react";
import { DRAFT_STATUSES, relationTypesBetween, type DraftStatus } from "@/domain/canvas";
import { STATUS_HINT, STATUS_LABEL } from "@/domain/model";
import type { CanvasNodeView } from "@/repo/canvas";
import { EvidencePicker, type PickedEvidence } from "@/components/domain/evidence-picker";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { Tip } from "@/components/ui/tooltip";
import type { CanvasCommands } from "./commands";
import { PointPopover } from "./PointPopover";
import { nodeTitle } from "./view";

const STATUS_OPTIONS = DRAFT_STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }));
const DEFAULT_TYPE = "associated_with";

type Kind = "relation" | "annotation";

export function LinkPopover({
  from,
  to,
  at,
  commands,
  onClose,
}: {
  from: CanvasNodeView;
  to: CanvasNodeView;
  at: XYPosition;
  commands: CanvasCommands;
  onClose: () => void;
}) {
  const canRelate = Boolean(from.entity && to.entity);
  const [kind, setKind] = useState<Kind>(canRelate ? "relation" : "annotation");
  const close = (done: Promise<unknown>) => {
    onClose();
    void done;
  };
  return (
    <PointPopover at={at} label="Nova ligação" onClose={onClose} className="w-80">
      {canRelate && (
        <Tabs value={kind} onValueChange={(v) => setKind(v as Kind)} className="mb-3">
          <SegmentedList aria-label="Tipo de ligação">
            <SegmentedTab value="relation">Relação</SegmentedTab>
            <SegmentedTab value="annotation">Só anotação</SegmentedTab>
          </SegmentedList>
        </Tabs>
      )}
      {kind === "relation" ? (
        <RelationForm from={from} to={to} onSubmit={(command) => close(commands.connect(command))} />
      ) : (
        <AnnotationForm from={from} to={to} onSubmit={(label) => close(commands.annotate(from.id, to.id, label))} />
      )}
    </PointPopover>
  );
}

function RelationForm({
  from,
  to,
  onSubmit,
}: {
  from: CanvasNodeView;
  to: CanvasNodeView;
  onSubmit: (command: Parameters<CanvasCommands["connect"]>[0]) => void;
}) {
  const [inverted, setInverted] = useState(false);
  const [picked, setPicked] = useState(DEFAULT_TYPE);
  const [status, setStatus] = useState<DraftStatus>("hypothesis");
  const [confidence, setConfidence] = useState("");
  const [evidence, setEvidence] = useState<PickedEvidence[]>([]);

  const [a, b] = inverted ? [to, from] : [from, to];
  const types = a.entity && b.entity ? relationTypesBetween(a.entity.type, b.entity.type) : [];
  const type = types.some((t) => t.type === picked) ? picked : (types[0]?.type ?? DEFAULT_TYPE);
  const value = Number(confidence);
  const invalid = confidence !== "" && (!Number.isInteger(value) || value < 0 || value > 100);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    onSubmit({
      from: a.id,
      to: b.id,
      type,
      status,
      confidence: confidence === "" ? undefined : value,
      evidenceIds: evidence.map((x) => x.id),
    });
  };

  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm break-words">
          <span className="font-medium">{nodeTitle(a)}</span>
          <span className="text-muted-foreground"> para </span>
          <span className="font-medium">{nodeTitle(b)}</span>
        </p>
        <Tip content="Inverter o sentido">
          <Button size="icon" variant="ghost" aria-label="Inverter o sentido" onClick={() => setInverted(!inverted)}>
            <ArrowLeftRight />
          </Button>
        </Tip>
      </div>
      <Field label="Relação">
        <Select value={type} onValueChange={setPicked} options={types.map((t) => ({ value: t.type, label: t.label }))} />
      </Field>
      <Field label="Status" hint={STATUS_HINT[status]}>
        <Select value={status} onValueChange={setStatus} options={STATUS_OPTIONS} />
      </Field>
      <Field label="Confiança (opcional)" error={invalid ? "Use um número inteiro de 0 a 100." : undefined}>
        <Input
          inputMode="numeric"
          value={confidence}
          onChange={(e) => setConfidence(e.target.value.trim())}
          placeholder="0 a 100"
        />
      </Field>
      <Field label="Evidência (opcional)">
        <EvidencePicker value={evidence} onChange={setEvidence} />
      </Field>
      <Button type="submit" variant="default" className="self-end">
        Criar relação
      </Button>
    </form>
  );
}

function AnnotationForm({
  from,
  to,
  onSubmit,
}: {
  from: CanvasNodeView;
  to: CanvasNodeView;
  onSubmit: (label: string) => void;
}) {
  const [label, setLabel] = useState("");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(label);
      }}
    >
      <p className="text-sm break-words">
        Anotação entre <span className="font-medium">{nodeTitle(from)}</span> e{" "}
        <span className="font-medium">{nodeTitle(to)}</span>
      </p>
      <Field label="Texto (opcional)" hint="Fica só neste canvas. Não entra em busca, revisão nem relatório.">
        <Input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Button type="submit" variant="default" className="self-end">
        Criar anotação
      </Button>
    </form>
  );
}
