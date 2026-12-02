/** Profile of an entity of any type, at /entity/:id. */
import { Link, useParams } from "react-router";
import { UserSearch } from "lucide-react";
import { useDb } from "@/app/query";
import { ENTITY_TABLES, getEntity } from "@/repo/entities";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Profile } from "./profile/Profile";

export function EntityPage() {
  const { id = "" } = useParams();
  const { data, error } = useDb(["profile", id], (db) => getEntity(db, id), ENTITY_TABLES);
  if (data) return <Profile key={data.id} entity={data} />;
  if (data === undefined && !error) return <Spinner className="m-6" />;
  return (
    <EmptyState
      icon={<UserSearch />}
      title={error ? "Não foi possível ler o registro" : "Registro não encontrado"}
      description={
        error ? `Nada foi alterado. ${error.message}` : "O endereço não corresponde a nenhum registro deste banco."
      }
      action={
        <Link to="/entities" className={buttonVariants()}>
          Ver entidades
        </Link>
      }
      className="h-full"
    />
  );
}
