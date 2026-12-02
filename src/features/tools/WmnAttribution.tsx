/** Attribution of the WhatsMyName dataset. Addresses are text to select, not links. */
import type { ReactNode } from "react";
import { WMN_DATASET as D } from "@/domain/wmn-dataset";
import { cn } from "@/lib/utils";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function Address({ children }: { children: string }) {
  return <span className="font-mono text-xs break-all">{children}</span>;
}

/** Full notice, for "Sobre". */
export function WmnAttribution() {
  return (
    <div className="selectable mt-5 text-sm">
      <h4 className="font-medium">WhatsMyName</h4>
      <p className="mt-0.5 text-muted-foreground">
        Dados usados na busca por nome de usuário. Dataset final, commit {D.commit.slice(0, 7)}; o projeto foi arquivado em{" "}
        {D.archivedOn}.
      </p>
      <dl className="mt-2 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-1.5 sm:grid-cols-[140px_minmax(0,1fr)]">
        <Row label="Fonte">
          <Address>{D.url}</Address>
        </Row>
        <Row label="SHA-256">
          <Address>{D.sha256}</Address>
        </Row>
        <Row label="Licença">
          {D.licenseName}: <Address>{D.licenseUrl}</Address>
        </Row>
        <Row label="Autores">{D.authors.join(", ")}</Row>
        <Row label="Modificações">
          Nenhuma no arquivo original. <span className="font-mono text-xs">wmn-overrides.json</span>, também sob{" "}
          {D.licenseName}, lista os {D.overriddenSites} sites que este app não consulta e por quê.
        </Row>
        <Row label="Garantias">
          Dados fornecidos sem garantias (Seção 5 da licença). Segundo o próprio projeto, os dados{" "}
          <q lang="en">will get less accurate over time</q>.
        </Row>
      </dl>
      <p lang="en" className="mt-3 text-xs text-muted-foreground">
        {D.license.map((line) => (
          <span key={line} className="block">
            {line}
          </span>
        ))}
      </p>
    </div>
  );
}

/** One line to keep beside the results. */
export function WmnCredit({ className }: { className?: string }) {
  return (
    <p className={cn("selectable text-xs break-words text-faint-foreground", className)}>
      Dados: WhatsMyName ({D.url}), dataset final de {D.archivedOn}. {D.license[0]}, {D.licenseName} ({D.licenseUrl}), sem
      alterações no arquivo. Ele está arquivado e perde precisão com o tempo.
    </p>
  );
}
