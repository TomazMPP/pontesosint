/** "Adicionar conta": from an URL or a handle to a linked account, in two steps. */
import { useState } from "react";
import { useAction } from "@/app/query";
import { useUi } from "@/app/store";
import { entityName, relationLabel, type Entity, type EntityType } from "@/domain/model";
import { addRelation, listRelations } from "@/repo/statements";
import { db, userCtx } from "@/lib/db";
import { Field, Input } from "@/components/ui/input";
import { NewEntityDialog } from "@/features/entities/NewEntityDialog";
import { useProfile } from "./context";
import { confirmNewFact } from "./fact";
import { FormBody } from "./FormBody";
import { StatementFields } from "./StatementFields";
import { draftErrors, draftInput, newDraft, type DraftErrors } from "./statement";

/** What was typed may turn out to be another kind of selector. */
const LINK_TYPE: Partial<Record<EntityType, string>> = {
  account: "owns_account",
  email: "uses_email",
  phone: "uses_phone",
  domain: "owns_domain",
};

export function AccountForm({ onDone }: { onDone: () => void }) {
  const { entity } = useProfile();
  const investigationId = useUi((s) => s.investigationId);
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(() => newDraft(investigationId));
  const [errors, setErrors] = useState<DraftErrors & { text?: string }>({});

  const link = useAction(
    async (account: Entity) => {
      const type = LINK_TYPE[account.type] ?? "associated_with";
      const linked = await listRelations(db, entity.id);
      if (linked.some((r) => r.type === type && r.other_id === account.id && r.review_state !== "rejected")) {
        throw new Error(`${entityName(account)} já está ligada a ${entity.label}.`);
      }
      await addRelation(userCtx(), { sourceId: entity.id, targetId: account.id, type, ...draftInput(draft) });
    },
    { error: "Não foi possível ligar a conta" },
  );

  const submit = async () => {
    const found: typeof errors = draftErrors(draft);
    if (!text.trim()) found.text = "Informe a URL ou o handle.";
    setErrors(found);
    if (Object.keys(found).length > 0) return false;
    const statement = `${entity.label} ${relationLabel("owns_account")} ${text.trim()}`;
    if (draft.status === "fact" && !(await confirmNewFact(statement, draft))) return false;
    setCreating(true);
    return false;
  };

  return (
    <>
      <FormBody
        title="Adicionar conta"
        description="Nome de usuário igual não prova que é a mesma pessoa. A ligação é uma alegação até você verificar com evidência."
        submitLabel="Continuar"
        disabled={link.isPending}
        onSubmit={submit}
        onDone={onDone}
      >
        <Field
          label="URL ou handle"
          hint="Na próxima etapa você confirma a plataforma ou usa a conta que já existe."
          error={errors.text}
        >
          <Input
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setErrors((x) => ({ ...x, text: undefined }));
            }}
            className="font-mono"
          />
        </Field>
        <StatementFields
          draft={draft}
          onChange={(patch) => {
            setDraft((d) => ({ ...d, ...patch }));
            setErrors((e) => ({ text: e.text }));
          }}
          errors={errors}
          withEvidence
        />
      </FormBody>
      {/* Outside of the form: its keys and its submit must not reach this one. */}
      <NewEntityDialog
        open={creating}
        onOpenChange={setCreating}
        initialType="account"
        initialLabel={text.trim()}
        investigationId={draft.investigationId}
        onCreated={(account) => link.mutate(account, { onSuccess: onDone })}
      />
    </>
  );
}
