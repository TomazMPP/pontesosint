/** Adds the entity to an investigation it is not in yet. */
import { useState } from "react";
import { useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { MEMBER_ROLE_LABEL, MEMBER_ROLES, type MemberRole } from "@/domain/model";
import { entityInvestigations } from "@/repo/entities";
import { addToInvestigation } from "@/repo/investigations";
import { userCtx } from "@/lib/db";
import { Field } from "@/components/ui/input";
import { Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { useProfile } from "./context";
import { FormBody } from "./FormBody";

const roleOptions = MEMBER_ROLES.map((value) => ({ value, label: MEMBER_ROLE_LABEL[value] }));

export function InvestigationForm({ onDone }: { onDone: () => void }) {
  const { entity, investigations } = useProfile();
  const active = useUi((s) => s.investigationId);
  const { data: member } = useDb(["profile-investigations", entity.id], (db) => entityInvestigations(db, entity.id), [
    "investigation",
    "investigation_entity",
  ]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [role, setRole] = useState<MemberRole>("related");
  const [error, setError] = useState<string>();

  const options = investigations
    .filter((i) => !i.deleted_at && !member?.some((m) => m.id === i.id))
    .map((i) => ({ value: i.id, label: i.title }));
  const value = chosen ?? options.find((o) => o.value === active)?.value ?? null;

  const submit = async () => {
    if (!value) {
      setError("Escolha a investigação.");
      return false;
    }
    await addToInvestigation(userCtx(), value, [entity.id], role);
  };

  return (
    <FormBody
      title="Adicionar à investigação"
      description="O registro continua na base global; a investigação passa a incluí-lo."
      submitLabel="Adicionar"
      disabled={!member || options.length === 0}
      onSubmit={submit}
      onDone={onDone}
    >
      {!member ? (
        <Spinner />
      ) : options.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {investigations.some((i) => !i.deleted_at)
            ? "Este registro já está em todas as investigações."
            : "Ainda não há investigações. Crie a primeira na tela Investigações."}
        </p>
      ) : (
        <>
          <Field label="Investigação" error={error}>
            <Select
              value={value}
              onValueChange={(v) => {
                setChosen(v);
                setError(undefined);
              }}
              options={options}
              placeholder="Escolher investigação"
            />
          </Field>
          <Field label="Papel">
            <Select value={role} onValueChange={setRole} options={roleOptions} />
          </Field>
        </>
      )}
    </FormBody>
  );
}
