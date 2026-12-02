/** Actions on the statements of a profile, and the one place where its dialogs live. */
import { useState, type ReactNode } from "react";
import { useAction } from "@/app/query";
import type { Entity } from "@/domain/model";
import {
  deleteAttribute,
  deleteRelation,
  restoreAttribute,
  restoreRelation,
  retractAttribute,
  retractRelation,
  reviewAttribute,
  reviewRelation,
  updateAttribute,
  updateRelation,
} from "@/repo/statements";
import { userCtx } from "@/lib/db";
import { confirmAction } from "@/lib/confirm";
import { ReasonDialog } from "@/components/domain/reason-dialog";
import { DialogContent } from "@/components/ui/dialog";
import { AccountForm } from "./AccountForm";
import { AttributeForm } from "./AttributeForm";
import { ComparePicker } from "./ComparePicker";
import { ProfileContext, type Profile, type ProfileDialog } from "./context";
import { EntityForm } from "./EntityForm";
import { confirmPromotion } from "./fact";
import { FormDialog } from "./FormBody";
import { InvestigationForm } from "./InvestigationForm";
import { RelationForm } from "./RelationForm";
import { statementText, type Statement } from "./statement";
import { useAllInvestigations } from "./useAllInvestigations";

const WRITES = {
  attribute: {
    update: updateAttribute,
    retract: retractAttribute,
    restore: restoreAttribute,
    review: reviewAttribute,
    remove: deleteAttribute,
  },
  relation: {
    update: updateRelation,
    retract: retractRelation,
    restore: restoreRelation,
    review: reviewRelation,
    remove: deleteRelation,
  },
};

const isStatementForm = (d: ProfileDialog) =>
  d.kind === "attribute" || d.kind === "relation" || d.kind === "account" || d.kind === "edit";

function DialogBodyFor({ entity, dialog, onDone }: { entity: Entity; dialog: ProfileDialog; onDone: () => void }) {
  switch (dialog.kind) {
    case "attribute":
      return <AttributeForm entity={entity} initialProp={dialog.prop} onDone={onDone} />;
    case "relation":
      return <RelationForm entity={entity} onDone={onDone} />;
    case "account":
      return <AccountForm onDone={onDone} />;
    case "edit":
      return dialog.statement.kind === "attribute" ? (
        <AttributeForm entity={entity} attribute={dialog.statement.row} onDone={onDone} />
      ) : (
        <RelationForm entity={entity} relation={dialog.statement.row} onDone={onDone} />
      );
    case "entity":
      return <EntityForm onDone={onDone} />;
    case "investigation":
      return <InvestigationForm onDone={onDone} />;
    case "compare":
      return <ComparePicker onDone={onDone} />;
  }
}

export function ProfileProvider({ entity, children }: { entity: Entity; children: ReactNode }) {
  const investigations = useAllInvestigations();
  // What is shown stays in state while the dialog closes, so it does not go blank on the way out.
  const [dialog, setDialog] = useState<{ what: ProfileDialog; open: boolean; serial: number } | null>(null);
  const [retracting, setRetracting] = useState<{ statement: Statement; open: boolean } | null>(null);

  const restore = useAction((s: Statement) => WRITES[s.kind].restore(userCtx(), s.row.id), {
    success: "Afirmação restaurada",
    error: "Não foi possível restaurar",
  });
  const review = useAction(
    (a: { s: Statement; state: "accepted" | "rejected" }) => WRITES[a.s.kind].review(userCtx(), a.s.row.id, a.state),
    { error: "Não foi possível registrar a revisão" },
  );
  const promote = useAction(
    async (s: Statement) => {
      if (await confirmPromotion(s)) await WRITES[s.kind].update(userCtx(), s.row.id, { status: "fact" });
    },
    { error: "Não foi possível promover" },
  );
  const remove = useAction(
    async (s: Statement) => {
      const ok = await confirmAction(
        "Excluir afirmação",
        `${statementText(s)}\nA exclusão apaga a afirmação e não pode ser desfeita. Para corrigir e manter o registro, retrate.`,
        "Excluir",
      );
      if (ok) await WRITES[s.kind].remove(userCtx(), s.row.id);
    },
    { error: "Não foi possível excluir" },
  );

  const profile: Profile = {
    entity,
    readOnly: entity.deleted_at != null,
    investigations,
    open: (what) => setDialog((d) => ({ what, open: true, serial: (d?.serial ?? 0) + 1 })),
    retract: (statement) => setRetracting({ statement, open: true }),
    restore: (s) => restore.mutate(s),
    promote: (s) => promote.mutate(s),
    remove: (s) => remove.mutate(s),
    review: (s, state) => review.mutate({ s, state }),
  };
  // Each one closes only itself: another may be open by the time a run ends.
  const close = (serial: number) => setDialog((d) => (d?.serial === serial ? { ...d, open: false } : d));

  return (
    <ProfileContext value={profile}>
      {children}
      <FormDialog open={dialog?.open ?? false} onOpenChange={(open) => setDialog((d) => d && { ...d, open })}>
        {dialog && (
          <DialogContent size={isStatementForm(dialog.what) ? "lg" : "md"}>
            <DialogBodyFor
              key={dialog.serial}
              entity={entity}
              dialog={dialog.what}
              onDone={() => close(dialog.serial)}
            />
          </DialogContent>
        )}
      </FormDialog>
      <ReasonDialog
        open={retracting?.open ?? false}
        onOpenChange={(open) =>
          setRetracting((r) => (r && r.statement === retracting?.statement ? { ...r, open } : r))
        }
        title="Retratar afirmação"
        description={
          retracting && (
            <>
              <span className="text-foreground">{statementText(retracting.statement)}</span>
              <br />
              Sai das listas e da busca, continua no histórico e pode ser restaurada.
            </>
          )
        }
        onConfirm={async (reason) => {
          if (retracting) await WRITES[retracting.statement.kind].retract(userCtx(), retracting.statement.row.id, reason);
        }}
      />
    </ProfileContext>
  );
}
