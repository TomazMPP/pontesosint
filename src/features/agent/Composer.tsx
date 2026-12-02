/** Where the person writes. What was typed stays while the panel is closed. */
import { SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Kbd } from "@/components/ui/misc";
import { modKey } from "@/lib/utils";
import { PROVIDERS } from "./config";
import { usePanel } from "./panel-store";
import type { ProviderId } from "@/agent/types";

export function Composer({
  draftKey,
  provider,
  blocked,
  pending,
  onSend,
}: {
  draftKey: string;
  provider: ProviderId;
  /** Why nothing can be sent now. */
  blocked: string | null;
  pending: boolean;
  onSend: (text: string) => void;
}) {
  const text = usePanel((s) => s.drafts[draftKey] ?? "");
  const setDraft = usePanel((s) => s.setDraft);
  const ready = text.trim() !== "" && blocked === null && !pending;
  const { recipient, host } = PROVIDERS[provider];
  return (
    <form
      className="flex shrink-0 flex-col gap-2 border-t border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSend(text.trim());
      }}
    >
      <Textarea
        aria-label="Mensagem para o agente"
        placeholder="Escreva o que você quer saber ou fazer"
        value={text}
        onChange={(e) => setDraft(draftKey, e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
        className="max-h-60"
      />
      <div className="flex items-end gap-2">
        <p className="min-w-0 flex-1 text-xs break-words text-muted-foreground">
          {blocked ?? `Vai para ${recipient} (${host}).`}
        </p>
        <Button type="submit" variant="default" disabled={!ready}>
          <SendHorizontal /> Enviar
          <Kbd className="max-sm:hidden">{modKey()} Enter</Kbd>
        </Button>
      </div>
    </form>
  );
}
