/** Every entity that is not a person. `?new=1` opens the creation dialog. */
import { Shapes } from "lucide-react";
import { ENTITY_TYPES } from "@/domain/model";
import { EntityList } from "./list-screen";

const TYPES = ENTITY_TYPES.filter((t) => t !== "person");
const NOUN = ["entidade", "entidades"] as const;

export function EntitiesPage() {
  return (
    <EntityList
      title="Entidades"
      description="Contas, e-mails, domínios, organizações e demais entidades."
      icon={<Shapes />}
      types={TYPES}
      noun={NOUN}
      newLabel="Nova entidade"
      emptyTitle="Nenhuma entidade"
      emptyDescription="Aqui ficam contas, e-mails, telefones, domínios, organizações e os demais registros que não são pessoas."
    />
  );
}
