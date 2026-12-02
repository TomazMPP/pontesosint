import { useState, type FormEvent } from "react";
import { EvidencePicker, type PickedEvidence } from "@/components/domain/evidence-picker";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormDialog, useDialogBusy } from "@/features/entities/profile/FormBody";
import { userCtx } from "@/lib/db";
import { SIGNAL_STRENGTHS, addSignal, type Signal, type SignalStrength } from "@/repo/matches";
import { STRENGTH_LABEL } from "./identity";

const DIRECTIONS: { value: Signal["direction"]; label: string }[] = [
  { value: "for", label: "A favor" },
  { value: "against", label: "Contra" },
];
const STRENGTHS = SIGNAL_STRENGTHS.map((value) => ({ value, label: STRENGTH_LABEL[value] }));

/** Records by hand a signal the app cannot compute. */
export function SignalDialog({
  open,
  onOpenChange,
  aId,
  bId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  aId: string;
  bId: string;
}) {
  return (
    <FormDialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <SignalForm aId={aId} bId={bId} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </FormDialog>
  );
}

function SignalForm({ aId, bId, onDone }: { aId: string; bId: string; onDone: () => void }) {
  const [direction, setDirection] = useState<Signal["direction"]>("for");
  const [strength, setStrength] = useState<SignalStrength>("medium");
  const [detail, setDetail] = useState("");
  const [evidence, setEvidence] = useState<PickedEvidence[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDialogBusy(busy);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (!detail.trim()) {
      setError("Descreva o sinal.");
      return;
    }
    setBusy(true);
    try {
      await addSignal(userCtx(), { aId, bId }, { direction, strength, detail, evidenceId: evidence[0]?.id });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="contents" onSubmit={(e) => void submit(e)}>
      <DialogHeader>
        <DialogTitle>Acrescentar sinal</DialogTitle>
        <DialogDescription>Algo que você verificou e que pesa na decisão, a favor ou contra.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Direção">
            <Select value={direction} onValueChange={setDirection} options={DIRECTIONS} />
          </Field>
          <Field label="Força">
            <Select value={strength} onValueChange={setStrength} options={STRENGTHS} />
          </Field>
        </div>
        <Field label="Descrição" error={error}>
          <Textarea
            value={detail}
            onChange={(e) => {
              setDetail(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit(e);
            }}
          />
        </Field>
        <Field label="Evidência (opcional)">
          <EvidencePicker value={evidence} onChange={setEvidence} max={1} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
        <Button type="submit" variant="default" disabled={busy}>
          Acrescentar
        </Button>
      </DialogFooter>
    </form>
  );
}
