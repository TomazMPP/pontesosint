import { useState } from "react";
import { useDb } from "@/app/query";
import { Field, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { GraphImageNode } from "@/domain/report/doc";
import { EVIDENCE_TABLES } from "@/repo/evidence";
import { imageOptions, mainCanvasId } from "@/repo/report-editor";
import { VaultImage } from "../IRView";
import { NodeForm, type NodeFormProps } from "./NodeForm";

type Attrs = GraphImageNode["attrs"];
const VIEWPORT = { x: 0, y: 0, zoom: 1 };

export function GraphImageForm({ attrs, investigationId, onSubmit }: NodeFormProps<Attrs>) {
  const [chosen, setChosen] = useState(attrs?.assetSha256 ?? "");
  const [caption, setCaption] = useState(attrs?.caption ?? "");
  const { data: images } = useDb(
    ["report-images", investigationId],
    (db) => imageOptions(db, investigationId),
    [...EVIDENCE_TABLES, "investigation_evidence"],
  );
  const { data: canvasId } = useDb(["report-canvas", investigationId], (db) => mainCanvasId(db, investigationId), [
    "canvas",
  ]);
  const options = [...new Map((images ?? []).map((i) => [i.sha256, { value: i.sha256, label: i.title }])).values()];
  const current = attrs && !options.some((o) => o.value === attrs.assetSha256);
  const canvas = attrs?.canvasId ?? canvasId;
  let hint: string | undefined;
  if (canvas === null) hint = "Esta investigação não tem canvas, e a imagem precisa de um.";
  else if (images?.length === 0) hint = "Nenhum PNG nesta investigação. Importe a imagem em Evidências.";

  return (
    <NodeForm
      title="Imagem do grafo"
      description="Usa um PNG das evidências. A imagem do canvas entra pelo canvas, em Exportar > Inserir em relatório."
      editing={attrs !== null}
      valid={chosen !== "" && Boolean(canvas)}
      onSubmit={() =>
        canvas &&
        onSubmit({
          canvasId: canvas,
          viewport: attrs?.viewport ?? VIEWPORT,
          assetSha256: chosen,
          caption: caption.trim(),
        })
      }
    >
      <Field label="Imagem" htmlFor="graph-image" hint={hint}>
        <Select
          id="graph-image"
          value={chosen || null}
          onValueChange={setChosen}
          options={current ? [{ value: attrs.assetSha256, label: "Imagem atual" }, ...options] : options}
          placeholder="Escolher imagem"
          disabled={options.length === 0 && !current}
        />
      </Field>
      {chosen && <VaultImage sha256={chosen} alt={caption || "Imagem escolhida"} />}
      <Field label="Legenda" hint="Diga o que a imagem mostra. Vira o texto alternativo.">
        <Textarea value={caption} maxLength={2000} rows={3} onChange={(e) => setCaption(e.target.value)} />
      </Field>
    </NodeForm>
  );
}
