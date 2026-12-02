import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { isLink } from "../editor/paste";
import { NodeForm } from "./NodeForm";

interface FormProps {
  /** Address under the cursor. Empty when there is none. */
  current: string;
  onSubmit: (href: string) => void;
}

function LinkForm({ current, onSubmit }: FormProps) {
  const [before] = useState(current);
  const [href, setHref] = useState(current);
  const typed = href.trim();
  return (
    <NodeForm
      title="Link"
      description="Só endereços http e https. O endereço aparece ao lado do texto."
      editing={before !== ""}
      valid={isLink(typed)}
      onSubmit={() => onSubmit(typed)}
    >
      <Field label="Endereço" error={typed && !isLink(typed) ? "Digite um endereço completo, com http ou https." : undefined}>
        <Input
          autoFocus
          value={href}
          maxLength={2048}
          placeholder="https://"
          className="font-mono"
          onChange={(e) => setHref(e.target.value)}
        />
      </Field>
      {before && (
        <Button variant="ghost" className="self-start" onClick={() => onSubmit("")}>
          Remover link
        </Button>
      )}
    </NodeForm>
  );
}

interface Props extends FormProps {
  open: boolean;
  onClose: () => void;
  returnFocus: () => HTMLElement;
}

export function LinkDialog({ open, onClose, returnFocus, current, onSubmit }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="sm" finalFocus={returnFocus}>
        <LinkForm
          current={current}
          onSubmit={(href) => {
            onSubmit(href);
            onClose();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
