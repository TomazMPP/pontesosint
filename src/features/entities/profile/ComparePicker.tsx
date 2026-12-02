/** Chooses the record to compare with. The decision itself is taken in the review screen. */
import { useNavigate } from "react-router";
import { ENTITY_TYPE_PLURAL } from "@/domain/model";
import { EntitySearchList } from "@/components/domain/entity-picker";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useProfile } from "./context";

export function ComparePicker({ onDone }: { onDone: () => void }) {
  const { entity } = useProfile();
  const navigate = useNavigate();
  return (
    <>
      <DialogHeader>
        <DialogTitle>Comparar identidade</DialogTitle>
        <DialogDescription>
          Escolha o outro registro entre {ENTITY_TYPE_PLURAL[entity.type].toLowerCase()}. Nada é unido sem a sua decisão.
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto border-t border-border">
        <EntitySearchList
          types={[entity.type]}
          excludeIds={[entity.id]}
          onPick={(other) => {
            onDone();
            navigate(`/review?tab=duplicates&a=${entity.id}&b=${other.id}`);
          }}
        />
      </div>
    </>
  );
}
