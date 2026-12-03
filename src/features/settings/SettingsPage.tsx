/**
 * Settings: API credentials (stored in the OS keychain; the webview only
 * ever sees whether a key is configured), appearance and app info.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Trash2 } from "lucide-react";
import { ipc, type SecretName } from "@/lib/ipc";
import { useUi } from "@/app/store";
import { useAction } from "@/app/query";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { Input, Field } from "@/components/ui/input";
import { Badge, SectionHeader } from "@/components/ui/misc";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, SegmentedList, SegmentedTab } from "@/components/ui/tabs";
import { AgentSettings } from "@/features/agent/AgentSettings";
import { WmnAttribution } from "@/features/tools/WmnAttribution";
import { BackupSection } from "./BackupSection";

const SECRET_INFO: Record<SecretName, { label: string; use: string }> = {
  anthropic: { label: "Anthropic", use: "Modelos Claude para o agente" },
  openai: { label: "OpenAI", use: "Modelos GPT para o agente" },
  openrouter: { label: "OpenRouter", use: "Outros modelos para o agente" },
  abliteration: { label: "abliteration.ai", use: "Modelos sem as recusas do treino, para o agente" },
  brave: { label: "Brave Search", use: "Busca na web" },
  tavily: { label: "Tavily", use: "Busca na web" },
  exa: { label: "Exa", use: "Busca na web" },
};

function SecretDialog({ name, onClose }: { name: SecretName | null; onClose: () => void }) {
  const [value, setValue] = useState("");
  const qc = useQueryClient();
  const save = useAction(
    async () => {
      if (!name) return;
      await ipc.setSecret(name, value.trim());
      await qc.invalidateQueries({ queryKey: ["secrets"] });
    },
    { success: "Chave salva no cofre do sistema", error: "Não foi possível salvar a chave" },
  );
  return (
    <Dialog
      open={name != null}
      onOpenChange={(o) => {
        if (!o) {
          setValue("");
          onClose();
        }
      }}
    >
      <DialogContent size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!value.trim()) return;
            save.mutate(undefined, {
              onSuccess: () => {
                setValue("");
                onClose();
              },
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>Chave {name ? SECRET_INFO[name].label : ""}</DialogTitle>
            <DialogDescription>Guardada no cofre de credenciais do sistema operacional. Ela não volta para a interface.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Chave de API">
              <Input
                type="password"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="font-mono"
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="default" disabled={!value.trim() || save.isPending}>
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SettingsPage() {
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const qc = useQueryClient();
  const [editing, setEditing] = useState<SecretName | null>(null);
  const secrets = useQuery({ queryKey: ["secrets"], queryFn: ipc.secretStatus });
  const info = useQuery({ queryKey: ["app-info"], queryFn: ipc.appInfo });
  const remove = useAction(
    async (name: SecretName) => {
      const ok = await ipc.confirm("Remover chave", `Remover a chave ${SECRET_INFO[name].label} do cofre do sistema?`, "Remover");
      if (!ok) return;
      await ipc.deleteSecret(name);
      await qc.invalidateQueries({ queryKey: ["secrets"] });
    },
    { error: "Não foi possível remover a chave" },
  );

  return (
    <Page>
      <PageHeader title="Configurações" />
      <PageBody>
        <div className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-6">
          <section>
            <SectionHeader title="Credenciais de API" />
            <p className="mt-2 mb-3 text-sm text-muted-foreground">
              As chaves ficam no cofre do sistema operacional e são usadas apenas pelo núcleo nativo do aplicativo.
            </p>
            <ul className="divide-y divide-border">
              {(secrets.data ?? []).map((s) => (
                <li key={s.name} className="flex items-center gap-3 py-2">
                  <KeyRound className="size-4 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{SECRET_INFO[s.name].label}</div>
                    <div className="text-xs text-muted-foreground">{SECRET_INFO[s.name].use}</div>
                  </div>
                  {s.configured ? <Badge>Configurada</Badge> : <Badge variant="outline">Ausente</Badge>}
                  <Button size="xs" onClick={() => setEditing(s.name)}>
                    {s.configured ? "Trocar" : "Adicionar"}
                  </Button>
                  {s.configured && (
                    <Button size="icon-sm" variant="ghost" aria-label="Remover chave" onClick={() => remove.mutate(s.name)}>
                      <Trash2 />
                    </Button>
                  )}
                </li>
              ))}
              {secrets.isError && <li className="py-2 text-sm text-destructive">Cofre indisponível. {secrets.error instanceof Error ? secrets.error.message : String(secrets.error)}</li>}
            </ul>
          </section>

          <AgentSettings />

          <section>
            <SectionHeader title="Aparência" />
            <div className="mt-3 flex items-center justify-between">
              <span className="text-sm">Tema</span>
              <Tabs value={theme} onValueChange={(v) => setTheme(v as "dark" | "light")}>
                <SegmentedList>
                  <SegmentedTab value="dark">Escuro</SegmentedTab>
                  <SegmentedTab value="light">Claro</SegmentedTab>
                </SegmentedList>
              </Tabs>
            </div>
          </section>

          <BackupSection />

          <section>
            <SectionHeader title="Sobre" />
            <dl className="mt-2 grid grid-cols-[140px_1fr] gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Versão</dt>
              <dd>{info.data?.version ?? "—"}</dd>
              <dt className="text-muted-foreground">SQLite</dt>
              <dd>{info.data?.sqliteVersion ?? "—"}</dd>
              <dt className="text-muted-foreground">Pasta de dados</dt>
              <dd className="font-mono text-xs break-all">{info.data?.dataDir ?? "—"}</dd>
            </dl>
            <WmnAttribution />
          </section>
        </div>
      </PageBody>
      <SecretDialog name={editing} onClose={() => setEditing(null)} />
    </Page>
  );
}
