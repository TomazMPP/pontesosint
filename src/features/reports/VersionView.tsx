/** A frozen version, as the exporters print it. */
import type { ReactNode } from "react";
import { useDb } from "@/app/query";
import { Spinner } from "@/components/ui/misc";
import { coverFields, type ReportIR } from "@/domain/report/ir";
import { exportIr } from "@/repo/reports";
import { Inlines, IRBlocks } from "./IRView";

function Fields({ fields }: { fields: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {fields.map(({ label, value }) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="[overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Version({ ir }: { ir: ReportIR }) {
  return (
    <article className="selectable flex flex-col gap-6 text-base [overflow-wrap:anywhere]">
      <header className="flex flex-col gap-3">
        <h2 className="text-lg">{ir.title}</h2>
        <Fields fields={coverFields(ir)} />
      </header>
      {ir.sections.map((section) => (
        <section key={section.key} className="flex flex-col gap-2">
          {section.key !== "cover" && (
            <h2 className="text-base">
              {section.number && `${section.number}. `}
              {section.title}
            </h2>
          )}
          <IRBlocks blocks={section.blocks} />
        </section>
      ))}
      <section className="flex flex-col gap-4">
        <h2 className="text-base">Apêndice: fontes</h2>
        {ir.sources.length === 0 && <p>Nenhuma fonte citada.</p>}
        {ir.sources.map((source) => (
          <div key={source.n} className="flex flex-col gap-1">
            <h3 className="text-sm">
              [E-{source.n}] {source.title}
            </h3>
            <Fields fields={source.fields.map((f) => ({ label: f.label, value: <Inlines nodes={f.value} /> }))} />
          </div>
        ))}
      </section>
      {ir.attributions.length > 0 && (
        <section className="flex flex-col gap-3 text-sm">
          <h2 className="text-base">Atribuições</h2>
          {ir.attributions.map((a) => (
            <div key={a.title}>
              <h3 className="text-sm">{a.title}</h3>
              {a.lines.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          ))}
        </section>
      )}
    </article>
  );
}

export function VersionView({ reportId, version }: { reportId: string; version: number }) {
  const { data: ir, error } = useDb(
    ["report-version", reportId, version],
    (db) => exportIr(db, reportId, version),
    ["report_version", "evidence"],
  );
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Não foi possível abrir a versão. {error.message}
      </p>
    );
  }
  return ir ? <Version ir={ir} /> : <Spinner />;
}
