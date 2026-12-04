/** A new session: the task, the model and what will leave the machine. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { Link } from "react-router";
import { useAction, useDb } from "@/app/query";
import { defaultTask, TASKS, getTask, type TaskId } from "@/agent/tasks";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { userCtx } from "@/lib/db";
import { ipc, localOnlyKey, type SecretStatus } from "@/lib/ipc";
import { setSetting } from "@/repo/audit";
import { getInvestigation, INVESTIGATION_TABLES } from "@/repo/investigations";
import { Caption, CheckRow, Disclosure, ErrorLine, PanelHeader } from "./bits";
import { Composer } from "./Composer";
import {
  firstModel,
  isLocalOnly,
  loadDefaults,
  PROVIDERS,
  suggestedModel,
  usableProviders,
  type AgentDefaults,
  type ModelChoice,
} from "./config";
import { EgressPreview } from "./EgressPreview";
import { budgetLimits, CLASS_LABEL, errorText } from "./format";
import { NEW_SESSION, usePanel } from "./panel-store";
import { loadRunner } from "./runtime";
import {
  pickedTarget,
  sessionTarget,
  startBlock,
  TARGET_EMPTY,
  TARGET_HINT,
  TARGET_LABEL,
  TARGET_TABLES,
  targetOptions,
  type TargetKind,
} from "./target";
import { toolsByClass, usesNetwork } from "./tools";

interface Props {
  investigationId: string | null;
  onBack: () => void;
  onStarted: (sessionId: string) => void;
}

export function NewSession({ investigationId, onBack, onStarted }: Props) {
  const secrets = useQuery({ queryKey: ["secrets"], queryFn: ipc.secretStatus, meta: { tables: [] } });
  const start = useDb(
    ["agent-start", investigationId],
    async (db) => {
      const [defaults, localOnly, investigation] = await Promise.all([
        loadDefaults(db),
        isLocalOnly(db, investigationId),
        investigationId ? getInvestigation(db, investigationId) : null,
      ]);
      return { defaults, localOnly, investigation };
    },
    ["setting", ...INVESTIGATION_TABLES],
  );
  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Nova sessão" onBack={onBack} />
      {(start.isPending || secrets.isPending) && <Spinner className="m-4" />}
      {start.isError && <ErrorLine error={start.error} />}
      {start.data && !secrets.isPending && (
        <Form
          {...start.data}
          secrets={secrets.data ?? null}
          secretsError={secrets.isError ? errorText(secrets.error) : null}
          onStarted={onStarted}
        />
      )}
    </div>
  );
}

function Form({
  defaults,
  localOnly,
  investigation,
  secrets,
  secretsError,
  onStarted,
}: {
  defaults: AgentDefaults;
  localOnly: boolean;
  investigation: { id: string; title: string } | null;
  /** Null when the keychain could not be read. */
  secrets: SecretStatus[] | null;
  secretsError: string | null;
  onStarted: (sessionId: string) => void;
}) {
  const [taskId, setTaskId] = useState<TaskId>(() => defaultTask(investigation !== null));
  const [picked, setPicked] = useState<ModelChoice>(defaults.model);
  const [autoNetwork, setAutoNetwork] = useState(false);
  const [local, setLocal] = useState(defaults.model.provider === "ollama");
  const [picks, setPicks] = useState<Partial<Record<TargetKind, string>>>({});
  const setDraft = usePanel((s) => s.setDraft);
  const draftKey = `${NEW_SESSION}:${investigation?.id ?? "none"}`;

  const task = getTask(taskId);
  const usable = usableProviders(secrets ?? [], localOnly);
  const { provider, model } = firstModel(usable, picked);
  const networked = usesNetwork(task);
  const kind = task.target;
  const targets = useDb(
    ["agent-targets", investigation?.id ?? null, kind ?? null],
    (db) => (kind && investigation ? targetOptions(db, kind, investigation.id) : Promise.resolve([])),
    kind ? TARGET_TABLES[kind] : [],
    { enabled: Boolean(kind && investigation) },
  );
  const target = kind ? pickedTarget(targets.data ?? [], picks[kind]) : null;
  const blocked = model.trim() ? startBlock(task, investigation !== null, target) : "Digite o nome do modelo.";

  // The state changes inside, not in a callback: the panel may be closed when it ends.
  const start = useAction(
    async (prompt: string) => {
      const runner = await loadRunner();
      const { sessionId } = await runner.start({
        investigationId: investigation?.id ?? null,
        task: taskId,
        prompt,
        target: sessionTarget(kind, target),
        model: { provider, model: model.trim() },
        budget: { ...defaults.budget, autoNetwork: networked && autoNetwork },
      });
      setDraft(draftKey, "");
      onStarted(sessionId);
    },
    { error: "Não foi possível começar a sessão" },
  );
  const setLocalOnly = useAction((on: boolean) => setSetting(userCtx(), localOnlyKey(investigation?.id ?? ""), on), {
    error: "Não foi possível salvar a escolha",
  });

  const onlyLocal = usable.length === 1;
  if (onlyLocal && !localOnly && !local && secrets !== null) return <NoKey onLocal={() => setLocal(true)} />;
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {secretsError && <p className="text-sm text-muted-foreground">Cofre indisponível. {secretsError}</p>}
        <Field label="Tarefa" hint={task.goal}>
          <Select value={taskId} onValueChange={setTaskId} options={TASKS.map((t) => ({ value: t.id, label: t.label }))} />
        </Field>
        {kind && investigation && (
          <Field
            label={TARGET_LABEL[kind]}
            hint={targets.data?.length === 0 ? TARGET_EMPTY[kind] : TARGET_HINT[kind]}
            error={targets.isError ? errorText(targets.error) : undefined}
          >
            <Select
              value={target}
              onValueChange={(id) => setPicks({ ...picks, [kind]: id })}
              options={targets.data ?? []}
              placeholder={targets.isPending ? "Carregando" : "Escolher"}
              disabled={!targets.data?.length}
            />
          </Field>
        )}
        <Disclosure summary={`${task.tools.length} ferramentas, iguais até o fim da sessão`}>
          {toolsByClass(task).map(({ permission, names }) => (
            <div key={permission} className="flex flex-col gap-0.5">
              <Caption>{CLASS_LABEL[permission]}</Caption>
              <p className="font-mono text-xs break-words">{names.join(", ")}</p>
            </div>
          ))}
        </Disclosure>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Provedor">
            <Select
              value={provider}
              onValueChange={(id) => setPicked({ provider: id, model: suggestedModel(id) })}
              options={usable.map((id) => ({ value: id, label: PROVIDERS[id].label }))}
            />
          </Field>
          <Field label="Modelo">
            <Input
              value={model}
              onChange={(e) => setPicked({ provider, model: e.target.value })}
              maxLength={120}
              className="font-mono text-xs"
            />
          </Field>
        </div>
        {investigation && (
          <CheckRow
            label="Só provedor local nesta investigação"
            hint="O app recusa provedores de nuvem em toda sessão dela."
            checked={localOnly}
            disabled={setLocalOnly.isPending}
            onChange={(on) => setLocalOnly.mutate(on)}
          />
        )}
        {networked && (
          <CheckRow
            label="Rede sem pedir depois de ler conteúdo de fora"
            hint="Vale nesta execução, e só quando todas as checagens passam. O que pode levar dados da investigação sempre pede aprovação."
            checked={autoNetwork}
            onChange={setAutoNetwork}
          />
        )}
        <p className="text-xs text-muted-foreground">Limites: {budgetLimits(defaults.budget)}.</p>
        <EgressPreview
          task={task}
          investigation={investigation}
          provider={provider}
          search={{ provider: defaults.searchProvider, hasKey: hasKey(secrets, defaults.searchProvider) }}
        />
      </div>
      <Composer
        draftKey={draftKey}
        provider={provider}
        blocked={blocked}
        pending={start.isPending}
        onSend={(text) => start.mutate(text)}
      />
    </>
  );
}

function hasKey(secrets: SecretStatus[] | null, name: string): boolean | null {
  return secrets && secrets.some((s) => s.name === name && s.configured);
}

function NoKey({ onLocal }: { onLocal: () => void }) {
  return (
    <EmptyState
      icon={<KeyRound />}
      title="Nenhum provedor com chave"
      description="O agente precisa de um modelo. Adicione uma chave de API em Configurações, ou use o Ollama, que roda nesta máquina e não precisa de chave."
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Link to="/settings" className={buttonVariants({ variant: "secondary" })}>
            Abrir Configurações
          </Link>
          <Button variant="ghost" onClick={onLocal}>
            Usar o Ollama
          </Button>
        </div>
      }
      className="h-full"
    />
  );
}
