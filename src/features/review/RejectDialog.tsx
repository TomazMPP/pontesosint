import { useState, type FormEvent } from "react";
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
import { Field, Input } from "@/components/ui/input";

/** Rejects proposals with an optional reason. Enter confirms; stays open if the action fails. */
export function RejectDialog({
  open,
  description,
  onClose,
  onConfirm,
  finalFocus,
}: {
  open: boolean;
  description: string;
  onClose: () => void;
  onConfirm: (reason: string | undefined) => Promise<unknown>;
  finalFocus: () => HTMLElement | null;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setReason("");
    setError(null);
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm(reason.trim() || undefined);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent size="sm" finalFocus={finalFocus}>
        <form className="contents" onSubmit={(e) => void submit(e)}>
          <DialogHeader>
            <DialogTitle>Rejeitar</DialogTitle>
            <DialogDescription className="break-words">{description}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Motivo (opcional)" hint="Fica no histórico do item." error={error}>
              <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
            <Button type="submit" disabled={busy}>
              Rejeitar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
