/** Asks for one text: the name of a canvas or group, or what a text node says. */
import { useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";

export function NameDialog({
  title,
  label = "Nome",
  initial = "",
  confirmLabel,
  multiline,
  finalFocus,
  onSubmit,
  onClose,
}: {
  title: string;
  label?: string;
  initial?: string;
  confirmLabel: string;
  multiline?: boolean;
  finalFocus?: () => HTMLElement | null;
  onSubmit: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (!text.trim()) {
      setError("Escreva alguma coisa.");
      return;
    }
    onSubmit(text.trim());
    onClose();
  };

  const field = {
    autoFocus: true,
    value: text,
    onChange: (e: { target: { value: string } }) => {
      setText(e.target.value);
      setError(null);
    },
  };

  const onTextKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm" finalFocus={finalFocus}>
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Field label={label} error={error}>
              {multiline ? <Textarea {...field} onKeyDown={onTextKey} /> : <Input {...field} />}
            </Field>
          </DialogBody>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
            <Button type="submit" variant="default">
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
