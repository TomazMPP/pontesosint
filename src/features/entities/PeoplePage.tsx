/** People of the knowledge base. `?new=1` opens the creation dialog. */
import { Users } from "lucide-react";
import type { EntityType } from "@/domain/model";
import { EntityList } from "./list-screen";

const TYPES: readonly EntityType[] = ["person"];
const NOUN = ["pessoa", "pessoas"] as const;

export function PeoplePage() {
  return (
    <EntityList
      title="Pessoas"
      description="Perfis de pessoas da base de conhecimento."
      icon={<Users />}
      types={TYPES}
      noun={NOUN}
      newLabel="Nova pessoa"
      emptyTitle="Nenhuma pessoa"
      emptyDescription="Aqui ficam as pessoas, com contas, atributos, relações e a fonte de cada afirmação."
    />
  );
}
