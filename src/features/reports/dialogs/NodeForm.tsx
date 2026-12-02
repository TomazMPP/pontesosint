/** Shell of the forms that insert or edit a node of the report. */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** What every node form receives. `attrs` is null when inserting. */
export interface NodeFormProps<A> {
  attrs: A | null;
  investigationId: string;
  onSubmit: (attrs: A) => void;
}

interface Props {
  title: string;
  description: string;
  editing: boolean;
  valid: boolean;
  onSubmit: () => void;
  children: ReactNode;
}

export function NodeForm({ title, description, editing, valid, onSubmit, children }: Props) {
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">{children}</DialogBody>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
        <Button type="submit" variant="default" disabled={!valid}>
          {editing ? "Salvar" : "Inserir"}
        </Button>
      </DialogFooter>
    </form>
  );
}

interface CheckProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}

export function CheckRow({ checked, onChange, children }: CheckProps) {
  return (
    <label className="flex min-h-7 items-center gap-2 rounded-sm px-1 text-sm hover:bg-accent">
      <input
        type="checkbox"
        className="accent-foreground"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}
