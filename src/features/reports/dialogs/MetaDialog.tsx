import { useState } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { TLP_MARKS, type ReportDoc, type Tlp } from "@/domain/report/doc";
import { NodeForm } from "./NodeForm";

type Meta = ReportDoc["meta"];
const NONE = "none";

interface FormProps {
  meta: Meta;
  onSubmit: (meta: Meta) => void;
}

function MetaForm({ meta, onSubmit }: FormProps) {
  const [title, setTitle] = useState(meta.title);
  const [author, setAuthor] = useState(meta.authorLabel ?? "");
  const [tlp, setTlp] = useState<string>(meta.tlp ?? NONE);
  return (
    <NodeForm
      title="Dados do relatório"
      description="Aparecem na capa e em todo arquivo exportado."
      editing
      valid={title.trim() !== ""}
      onSubmit={() =>
        onSubmit({
          investigationId: meta.investigationId,
          title: title.trim(),
          ...(author.trim() && { authorLabel: author.trim() }),
          ...(tlp !== NONE && { tlp: tlp as Tlp }),
        })
      }
    >
      <Field label="Título">
        <Input value={title} maxLength={300} required onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Autoria" hint="Nome ou identificação que vai na capa. Opcional.">
        <Input value={author} maxLength={300} onChange={(e) => setAuthor(e.target.value)} />
      </Field>
      <Field label="Marcação" htmlFor="report-tlp" hint="Com quem o relatório pode ser compartilhado, pelo padrão TLP 2.0.">
        <Select
          id="report-tlp"
          value={tlp}
          onValueChange={setTlp}
          options={[{ value: NONE, label: "Nenhuma" }, ...TLP_MARKS.map((mark) => ({ value: mark, label: mark }))]}
        />
      </Field>
    </NodeForm>
  );
}

interface Props extends FormProps {
  open: boolean;
  onClose: () => void;
}

export function MetaDialog({ open, onClose, meta, onSubmit }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="sm">
        <MetaForm
          meta={meta}
          onSubmit={(next) => {
            onSubmit(next);
            onClose();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
