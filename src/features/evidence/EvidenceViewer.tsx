/**
 * Shows the collected bytes without running them: raster images through a blob
 * URL and everything textual, markup included, as plain source text.
 */
import { useEffect, useState } from "react";
import type { EvidenceView } from "@/repo/evidence";
import { Spinner } from "@/components/ui/misc";
import { blobUrl, readBlobText } from "@/lib/ipc";
import { formatBytes } from "@/lib/utils";
import { capText, MAX_TEXT_CHARS, tooLarge, vaultMessage, viewerKind } from "./view";

type Preview =
  | { state: "loading" }
  | { state: "text"; text: string }
  | { state: "image"; url: string }
  | { state: "error"; message: string };

/** Reads one blob. Mount it with a `key` per hash; the object URL dies with it. */
function usePreview(sha256: string, mime: string | null, kind: "text" | "image"): Preview {
  const [preview, setPreview] = useState<Preview>({ state: "loading" });
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    const load = async () => {
      try {
        if (kind === "text") {
          const text = await readBlobText(sha256);
          if (!cancelled) setPreview({ state: "text", text });
          return;
        }
        const created = await blobUrl(sha256, mime);
        if (cancelled) {
          URL.revokeObjectURL(created);
          return;
        }
        url = created;
        setPreview({ state: "image", url });
      } catch (e) {
        if (!cancelled) setPreview({ state: "error", message: vaultMessage(e) });
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [sha256, mime, kind]);
  return preview;
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function PlainText({ text }: { text: string }) {
  const shown = capText(text);
  return (
    <>
      <pre
        tabIndex={0}
        aria-label="Conteúdo da evidência"
        className="selectable max-h-96 overflow-auto rounded-md bg-sunken p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
      >
        {shown.text}
      </pre>
      {shown.capped && (
        <Note>
          Mostrando os primeiros {MAX_TEXT_CHARS.toLocaleString("pt-BR")} de {text.length.toLocaleString("pt-BR")}{" "}
          caracteres. Exporte o arquivo para ver tudo.
        </Note>
      )}
    </>
  );
}

function ExtractedText({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <>
      <Note>Texto extraído, guardado no banco:</Note>
      <PlainText text={text} />
    </>
  );
}

function BlobPreview({ evidence, sha256, kind }: { evidence: EvidenceView; sha256: string; kind: "text" | "image" }) {
  const preview = usePreview(sha256, evidence.mime, kind);
  switch (preview.state) {
    case "loading":
      return <Spinner className="my-4" />;
    case "text":
      return preview.text ? <PlainText text={preview.text} /> : <Note>O arquivo está vazio.</Note>;
    case "image":
      return (
        <img
          src={preview.url}
          alt={evidence.title}
          className="max-h-96 max-w-full self-start rounded-md bg-sunken object-contain"
        />
      );
    case "error":
      return (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {preview.message}
          </p>
          <ExtractedText text={evidence.content_text} />
        </>
      );
  }
}

export function EvidenceViewer({ evidence }: { evidence: EvidenceView }) {
  const { sha256, mime, size, content_text: text } = evidence;
  const kind = viewerKind(mime);
  if (!sha256) return text ? <PlainText text={text} /> : <Note>Referência sem arquivo: só os metadados foram registrados.</Note>;
  if (kind === "none" || tooLarge(kind, size)) {
    return (
      <>
        <Note>
          {kind === "none"
            ? `Este tipo de arquivo (${mime ?? "desconhecido"}) não abre aqui. Exporte para ver.`
            : `O arquivo tem ${formatBytes(size)} e não abre aqui. Exporte para ver.`}
        </Note>
        <ExtractedText text={text} />
      </>
    );
  }
  return <BlobPreview key={sha256} evidence={evidence} sha256={sha256} kind={kind} />;
}
