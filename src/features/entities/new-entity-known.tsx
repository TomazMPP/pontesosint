/** Records the creation dialog found for what is being typed. */
import type { ReactNode } from "react";
import { EntityAvatar } from "@/components/domain/entity-icon";
import { ReviewBadge } from "@/components/domain/status";
import { Badge } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import type { Entity } from "@/domain/model";
import { cn } from "@/lib/utils";
import { identifyingData, isSelector, quantity } from "./list-format";

const MAX_NAMESAKES = 5;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex flex-col gap-2 rounded-md bg-sunken px-3 py-2.5 text-sm">
      {children}
    </div>
  );
}

function Row({ entity: e, children }: { entity: Entity; children?: ReactNode }) {
  const detail = identifyingData(e) || e.summary;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <EntityAvatar type={e.type} size="sm" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn("selectable truncate font-medium", isSelector(e.type) && "font-mono text-xs")}>{e.label}</span>
          {e.deleted_at && <Badge variant="outline">Excluído</Badge>}
          <ReviewBadge state={e.review_state} />
        </span>
        {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
      </div>
      {children}
    </div>
  );
}

/** The selector is already there: it is used or opened, never duplicated. */
export function ExistingRecord({ entity, onOpen }: { entity: Entity; onOpen?: () => void }) {
  return (
    <Panel>
      <p className="font-medium">
        {entity.deleted_at ? "Este registro já existe, entre os excluídos." : "Este registro já existe."}
      </p>
      <Row entity={entity}>
        {onOpen && (
          <Button size="xs" onClick={onOpen}>
            Abrir
          </Button>
        )}
      </Row>
      <p className="selectable font-mono text-xs break-all text-faint-foreground">{entity.dedupe_key}</p>
      <p className="text-xs text-muted-foreground">O que foi preenchido aqui não altera o registro existente.</p>
    </Panel>
  );
}

/** Same name is a warning, not a duplicate. */
export function Namesakes({
  people,
  disabled,
  onUse,
  onOpen,
}: {
  people: Entity[];
  disabled?: boolean;
  onUse: (entity: Entity) => void;
  onOpen?: (entity: Entity) => void;
}) {
  const hidden = people.length - MAX_NAMESAKES;
  return (
    <Panel>
      <p>
        <span className="font-medium">
          {quantity(people.length, "pessoa já tem", "pessoas já têm")} este nome.
        </span>{" "}
        <span className="text-muted-foreground">Nomes iguais não provam que é a mesma pessoa.</span>
      </p>
      <ul className="flex flex-col gap-2">
        {people.slice(0, MAX_NAMESAKES).map((e) => (
          <li key={e.id}>
            <Row entity={e}>
              {onOpen && (
                <Button size="xs" variant="ghost" aria-label={`Abrir ${e.label}`} onClick={() => onOpen(e)}>
                  Abrir
                </Button>
              )}
              <Button size="xs" disabled={disabled} aria-label={`Usar o registro de ${e.label}`} onClick={() => onUse(e)}>
                Usar
              </Button>
            </Row>
          </li>
        ))}
      </ul>
      {hidden > 0 && <p className="text-xs text-faint-foreground">E mais {hidden}.</p>}
    </Panel>
  );
}
