import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";

/** A hash or URL as selectable mono text, with a copy button. Never a link. */
export function CopyValue({ value, label }: { value: string; label: string }) {
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => toast.show("Copiado"),
      (e) => toast.error("Não foi possível copiar", e),
    );
  return (
    <span className="flex min-w-0 items-start gap-1">
      <span className="selectable min-w-0 flex-1 font-mono text-xs leading-5 break-all">{value}</span>
      <Tip content={`Copiar ${label}`}>
        <Button variant="ghost" size="icon-sm" aria-label={`Copiar ${label}`} onClick={copy}>
          <Copy />
        </Button>
      </Tip>
    </span>
  );
}
