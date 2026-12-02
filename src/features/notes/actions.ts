/** What a person can do with a stored note, shared by the list and the inspector. */
import { useAction } from "@/app/query";
import { deleteNote, restoreNote, reviewNote } from "@/repo/notes";
import { userCtx } from "@/lib/db";
import { confirmAction } from "@/lib/confirm";

export function useNoteActions(id: string) {
  const review = useAction((state: "accepted" | "rejected") => reviewNote(userCtx(), id, state), {
    error: "Não foi possível registrar a revisão",
  });
  const restore = useAction(() => restoreNote(userCtx(), id), {
    success: "Nota restaurada",
    error: "Não foi possível restaurar a nota",
  });
  const remove = useAction(
    async () => {
      const ok = await confirmAction("Excluir nota", "Ela sai das listas e da busca. Dá para restaurar depois.", "Excluir");
      if (ok) await deleteNote(userCtx(), id);
    },
    { error: "Não foi possível excluir a nota" },
  );
  return { review, restore, remove };
}
