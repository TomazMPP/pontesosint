/** Inside of a dialog with a form: header, fields, error line, Enter or Ctrl+Enter to submit. */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const Busy = createContext<RefObject<boolean> | null>(null);

/** Dialog that stays open while its form saves, so that the end of a run finds its own dialog. */
export function FormDialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const busy = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next && busy.current) details.cancel();
        else onOpenChange(next);
      }}
    >
      <Busy value={busy}>{children}</Busy>
    </Dialog>
  );
}

/** How a form tells the `FormDialog` around it that it is saving. */
export function useDialogBusy(busy: boolean) {
  const dialog = useContext(Busy);
  useEffect(() => {
    if (!dialog || !busy) return;
    dialog.current = true;
    return () => {
      dialog.current = false;
    };
  }, [dialog, busy]);
}

export function FormBody({
  title,
  description,
  submitLabel = "Salvar",
  disabled,
  onSubmit,
  onDone,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  submitLabel?: string;
  disabled?: boolean;
  /** Resolve with `false` to keep the form open (invalid fields, refused confirmation). */
  onSubmit: () => Promise<boolean | void>;
  onDone: () => void;
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useDialogBusy(busy);

  const submit = async () => {
    if (busy || disabled) return;
    setBusy(true);
    setError(null);
    try {
      if ((await onSubmit()) !== false) onDone();
      else requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      ref={form}
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        // Popovers of the fields are portals: their keys bubble through React only.
        const inside = e.currentTarget.contains(e.target as Node);
        if (inside && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className="truncate">{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">{children}</DialogBody>
      <DialogFooter>
        {error && (
          <p role="alert" className="selectable mr-auto min-w-0 text-xs break-words text-destructive">
            {error}
          </p>
        )}
        <DialogClose disabled={busy} render={<Button variant="ghost" type="button" />}>
          Cancelar
        </DialogClose>
        <Button type="submit" variant="default" disabled={busy || disabled}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
