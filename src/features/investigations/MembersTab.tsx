import { useMemo, useState } from "react";
import { Plus, UserMinus, Users } from "lucide-react";
import { useAction } from "@/app/query";
import { BatchBar } from "@/components/domain/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { ENTITY_TYPE_PLURAL, ENTITY_TYPES, type EntityType, type MemberRole } from "@/domain/model";
import { normalizeText } from "@/domain/normalize";
import { EntityTable } from "@/features/entities/EntityTable";
import { NewEntityDialog } from "@/features/entities/NewEntityDialog";
import { confirmAction } from "@/lib/confirm";
import { userCtx } from "@/lib/db";
import { removeFromInvestigation, setMemberRole } from "@/repo/investigations";
import { AddMembersDialog } from "./AddMembersDialog";
import { ROLE_OPTIONS, useMembers } from "./useMembers";

const NONE: ReadonlySet<string> = new Set();

export function MembersTab({ investigationId }: { investigationId: string }) {
  const { data, error } = useMembers(investigationId);
  const [text, setText] = useState("");
  const [type, setType] = useState<EntityType | "all">("all");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NONE);
  const [dialog, setDialog] = useState<"add" | "new" | null>(null);

  const rows = useMemo(() => {
    const q = normalizeText(text);
    return (data?.entities ?? []).filter(
      (e) => (type === "all" || e.type === type) && (!q || normalizeText(`${e.label} ${e.summary ?? ""}`).includes(q)),
    );
  }, [data, type, text]);

  // A row hidden by the filter or already removed must not be touched by a batch action.
  const selection = useMemo(() => new Set(rows.map((e) => e.id).filter((id) => chosen.has(id))), [rows, chosen]);

  const changeRole = useAction(
    ({ ids, role }: { ids: string[]; role: MemberRole }) => setMemberRole(userCtx(), investigationId, ids, role),
    { error: "Não foi possível mudar o papel" },
  );
  const remove = useAction(
    async (ids: string[]) => {
      const what = ids.length === 1 ? "1 membro" : `${ids.length} membros`;
      const ok = await confirmAction(
        "Remover da investigação",
        `Remover ${what} desta investigação? As entidades e as afirmações continuam na base global.`,
        "Remover",
      );
      if (!ok) return;
      await removeFromInvestigation(userCtx(), investigationId, ids);
      setChosen(NONE);
    },
    { error: "Não foi possível remover da investigação" },
  );

  if (error && !data) return <EmptyState title="Não foi possível ler os membros" description={error.message} />;
  if (!data) return <Spinner className="mx-6 my-4" />;

  const ids = [...selection];
  const removeButton = (
    <Button variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(ids)}>
      <UserMinus /> Remover da investigação
    </Button>
  );
  const addButton = (
    <Button variant="default" onClick={() => setDialog("add")}>
      <Plus /> Adicionar
    </Button>
  );
  const typeOptions = [
    { value: "all" as const, label: "Todos os tipos" },
    ...ENTITY_TYPES.filter((t) => data.entities.some((e) => e.type === t)).map((value) => ({
      value,
      label: ENTITY_TYPE_PLURAL[value],
    })),
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {data.entities.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 py-3">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Filtrar membros"
            aria-label="Filtrar membros"
            className="h-7 max-w-64 min-w-32 flex-1"
          />
          <Select
            value={type}
            onValueChange={setType}
            options={typeOptions}
            aria-label="Filtrar por tipo"
            className="h-7 w-40"
          />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {selection.size === 1 && removeButton}
            <Button onClick={() => setDialog("new")}>Nova entidade</Button>
            {addButton}
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {data.entities.length === 0 ? (
          <EmptyState
            icon={<Users />}
            title="Nenhum membro ainda"
            description="Aqui ficam as pessoas, contas e demais entidades desta investigação, cada uma com um papel."
            action={
              <div className="flex items-center gap-2">
                {addButton}
                <Button onClick={() => setDialog("new")}>Nova entidade</Button>
              </div>
            }
          />
        ) : (
          <EntityTable
            aria-label="Membros da investigação"
            entities={rows}
            roles={data.roles}
            onRoleChange={(id, role) => changeRole.mutate({ ids: [id], role })}
            selection={selection}
            onSelectionChange={setChosen}
            empty={
              <EmptyState
                title="Nenhum membro neste filtro"
                description="Nenhum membro corresponde ao texto e ao tipo escolhidos."
                action={
                  <Button
                    onClick={() => {
                      setText("");
                      setType("all");
                    }}
                  >
                    Limpar filtros
                  </Button>
                }
              />
            }
          />
        )}
        <BatchBar count={selection.size} onClear={() => setChosen(NONE)}>
          <Select<MemberRole>
            value={null}
            onValueChange={(role) => changeRole.mutate({ ids, role })}
            options={ROLE_OPTIONS}
            placeholder="Mudar papel"
            aria-label="Mudar papel dos selecionados"
            className="h-7 w-32"
          />
          {removeButton}
        </BatchBar>
      </div>
      <AddMembersDialog
        open={dialog === "add"}
        onOpenChange={(open) => setDialog(open ? "add" : null)}
        investigationId={investigationId}
        memberIds={[...data.roles.keys()]}
      />
      <NewEntityDialog
        open={dialog === "new"}
        onOpenChange={(open) => setDialog(open ? "new" : null)}
        investigationId={investigationId}
      />
    </div>
  );
}
