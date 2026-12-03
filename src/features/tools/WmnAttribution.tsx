/**
 * Attribution of the WhatsMyName dataset, once, in "Sobre". CC BY-SA 4.0 asks
 * for it in a reasonable place, not beside every result. Addresses are text to
 * select, not links.
 */
import type { ReactNode } from "react";
import { WMN_DATASET as D } from "@/domain/wmn-dataset";
import { Disclosure } from "@/features/agent/bits";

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

export function WmnAttribution() {
  return (
    <div className="selectable mt-5 text-sm">
      <h4 className="font-medium">Créditos</h4>
      <p className="mt-0.5 text-muted-foreground">
        A busca de nome de usuário parte da lista de sites do WhatsMyName ({D.license[0]}), usada sob {D.licenseName}, sem
        alterações no arquivo e sem garantias.
      </p>
      <Disclosure summary="Fonte, autores e licença" className="mt-1">
        <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[120px_minmax(0,1fr)]">
          <Row label="Fonte">
            <Address>{D.url}</Address>
          </Row>
          <Row label="Versão">
            Dataset final, commit <Address>{D.commit.slice(0, 7)}</Address>, SHA-256 <Address>{D.sha256}</Address>
          </Row>
          <Row label="Autores">{D.authors.join(", ")}</Row>
          <Row label="Modificações">
            Nenhuma no arquivo original. <span className="font-mono text-xs">wmn-overrides.json</span>, também sob{" "}
            {D.licenseName}, lista os {D.overriddenSites} sites que este app não consulta e por quê.
          </Row>
          <Row label="Licença">
            {D.licenseName}: <Address>{D.licenseUrl}</Address>. Dados fornecidos sem garantias (Seção 5 da licença).
          </Row>
        </dl>
        <p lang="en" className="text-xs text-muted-foreground">
          {D.license.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </p>
      </Disclosure>
    </div>
  );
}
