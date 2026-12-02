/** Adds evidence: files through the native picker, pasted text, or a URL without a file. */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from "react";
import { useNavigate } from "react-router";
import { FilePlus2, X } from "lucide-react";
import { useDb } from "@/app/query";
import { evidenceHref } from "@/app/links";
import { createEvidence, evidenceByHash, EVIDENCE_TABLES, type EvidenceCopy } from "@/repo/evidence";
import { db, userCtx } from "@/lib/db";
import { ipc, readBlobText, type Imported, type ImportedFile } from "@/lib/ipc";
import { formatBytes } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { Tip } from "@/components/ui/tooltip";
import { CopyValue } from "./CopyValue";
import { draftError, newDraft, toNewEvidence, type EvidenceDraft, type EvidencePrefill } from "./draft";
import { EvidenceFields } from "./EvidenceFields";
import { guessKind, MAX_INDEX_BYTES, titleFromFilename, vaultMessage, viewerKind } from "./view";

type Mode = "files" | "text" | "reference";

interface FileItem {
  file: ImportedFile;
  draft: EvidenceDraft;
  /** Register although the same bytes are already there. */
  force: boolean;
}

interface Registered {
  id: string;
  title: string;
  sha256: string | null;
}

/** Textual files also go into the search index. */
async function indexableText(file: ImportedFile): Promise<string | null> {
  if (viewerKind(file.mime) !== "text" || file.size > MAX_INDEX_BYTES) return null;
  return readBlobText(file.sha256);
}

function CopyNotice({
  copy,
  force,
  onForce,
  onOpen,
}: {
  copy: EvidenceCopy;
  force: boolean;
  onForce: (force: boolean) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-md bg-sunken px-3 py-2 text-sm">
      <p className="min-w-0 flex-1 basis-56 break-words">
        Este conteúdo já está registrado como <span className="font-medium">{copy.title}</span>
        {copy.deleted_at && ", entre as excluídas"}.
      </p>
      <Button size="xs" onClick={() => onOpen(copy.id)}>
        Abrir
      </Button>
      <Button size="xs" variant={force ? "default" : "ghost"} aria-pressed={force} onClick={() => onForce(!force)}>
        Registrar mesmo assim
      </Button>
    </div>
  );
}

function FileBlock({
  item,
  copy,
  onChange,
  onRemove,
  onOpen,
}: {
  item: FileItem;
  copy: EvidenceCopy | undefined;
  onChange: (patch: Partial<FileItem>) => void;
  onRemove: () => void;
  onOpen: (id: string) => void;
}) {
  const { file, draft, force } = item;
  return (
    <li className="flex flex-col gap-3 border-b border-border py-4 last:border-b-0">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={file.filename}>
            {file.filename}
          </p>
          <p className="text-xs text-muted-foreground">
            {file.mime} · {formatBytes(file.size)}
          </p>
          <CopyValue value={file.sha256} label="SHA-256" />
        </div>
        <Tip content="Tirar da lista">
          <Button variant="ghost" size="icon-sm" aria-label={`Tirar ${file.filename} da lista`} onClick={onRemove}>
            <X />
          </Button>
        </Tip>
      </div>
      {copy && <CopyNotice copy={copy} force={force} onForce={(f) => onChange({ force: f })} onOpen={onOpen} />}
      {(!copy || force) && (
        <EvidenceFields draft={draft} onChange={(patch) => onChange({ draft: { ...draft, ...patch } })} />
      )}
    </li>
  );
}

function RegisteredList({ rows, onOpen }: { rows: Registered[]; onOpen: (id: string) => void }) {
  return (
    <ul className="flex flex-col">
      {rows.map((r) => (
        <li key={r.id} className="flex items-start gap-3 border-b border-border py-2.5 last:border-b-0">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium" title={r.title}>
              {r.title}
            </p>
            {r.sha256 ? (
              <CopyValue value={r.sha256} label="SHA-256" />
            ) : (
              <p className="text-xs text-muted-foreground">Referência sem arquivo</p>
            )}
          </div>
          <Button size="xs" onClick={() => onOpen(r.id)}>
            Abrir
          </Button>
        </li>
      ))}
    </ul>
  );
}

function ImportForm({
  prefill,
  drops,
  chooseRef,
  onOpen,
}: {
  prefill: EvidencePrefill;
  drops: number;
  chooseRef: Ref<HTMLButtonElement>;
  onOpen: (id: string) => void;
}) {
  const [mode, setMode] = useState<Mode>("files");
  const [files, setFiles] = useState<FileItem[]>([]);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState(() => newDraft(prefill, "text"));
  const [textCopy, setTextCopy] = useState<EvidenceCopy | null>(null);
  const [forceText, setForceText] = useState(false);
  const [registered, setRegistered] = useState<Registered[]>([]);
  const [finished, setFinished] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** How many of `drops` were already asked for. */
  const taken = useRef(0);

  const hashes = files.map((f) => f.file.sha256);
  const { data: copies = [] } = useDb(
    ["evidence-copies", hashes],
    (d) => evidenceByHash(d, hashes),
    EVIDENCE_TABLES,
    { enabled: hashes.length > 0, keepPrevious: true },
  );
  const copyOf = (sha256: string) => copies.find((c) => c.sha256 === sha256);
  const pending = files.filter((f) => f.force || !copyOf(f.file.sha256));

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(vaultMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const addFiles = (read: () => Promise<Imported>) =>
    run(async () => {
      setMode("files");
      setFinished(false);
      const { files: chosen, failed } = await read();
      setError(failed.map((f) => `${f.name}: ${vaultMessage(f.error)}`).join("\n") || null);
      setFiles((current) => {
        const known = new Set(current.map((f) => f.file.sha256));
        const fresh = chosen.filter((f) => !known.has(f.sha256) && known.add(f.sha256));
        return [
          ...current,
          ...fresh.map((file) => ({
            file,
            draft: newDraft(prefill, guessKind(file.mime), titleFromFilename(file.filename)),
            force: false,
          })),
        ];
      });
    });

  useEffect(() => {
    // The dialog was closed and starts counting again.
    if (drops < taken.current) taken.current = 0;
    const count = drops - taken.current;
    if (busy || count === 0) return;
    taken.current = drops;
    void addFiles(() => ipc.importDropped(count));
  }, [drops, busy]);

  const patchFile = (sha256: string, patch: Partial<FileItem>) =>
    setFiles((all) => all.map((f) => (f.file.sha256 === sha256 ? { ...f, ...patch } : f)));
  const dropFile = (sha256: string) => setFiles((all) => all.filter((f) => f.file.sha256 !== sha256));

  const registerFiles = async () => {
    // Checked again: the copies on screen may still be loading.
    const known = new Set((await evidenceByHash(db, hashes)).map((c) => c.sha256));
    const todo = files.filter((f) => f.force || !known.has(f.file.sha256));
    if (todo.length === 0) return;
    const problem = todo.map((f) => draftError(f.draft, false)).find(Boolean);
    if (problem) throw new Error(problem);
    // One at a time: what was written stays written if a later file fails.
    for (const { file, draft: d } of todo) {
      const ev = await createEvidence(userCtx(), { ...toNewEvidence(d), ...file, contentText: await indexableText(file) });
      setRegistered((rows) => [...rows, ev]);
      dropFile(file.sha256);
    }
    setFinished(true);
  };

  const registerText = async () => {
    if (!text.trim()) throw new Error("Cole o texto que vai para o cofre.");
    const problem = draftError(draft, false);
    if (problem) throw new Error(problem);
    const blob = await ipc.putText(text);
    const [copy] = await evidenceByHash(db, [blob.sha256]);
    if (copy && !forceText) {
      setTextCopy(copy);
      return;
    }
    const ev = await createEvidence(userCtx(), {
      ...toNewEvidence(draft),
      ...blob,
      mime: "text/plain",
      contentText: blob.size <= MAX_INDEX_BYTES ? text : null,
    });
    setRegistered([ev]);
    setFinished(true);
  };

  const registerReference = async () => {
    const problem = draftError(draft, true);
    if (problem) throw new Error(problem);
    const ev = await createEvidence(userCtx(), toNewEvidence(draft));
    setRegistered([ev]);
    setFinished(true);
  };

  const changeMode = (next: Mode) => {
    setMode(next);
    setError(null);
    // Only an untouched draft follows the mode's usual kind.
    if (!draft.title && next !== "files") setDraft((d) => ({ ...d, kind: next === "text" ? "text" : "webpage" }));
  };

  const ready = mode !== "files" || pending.length > 0;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    void run(mode === "files" ? registerFiles : mode === "text" ? registerText : registerReference);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    // Keys from the pickers' popups bubble through React, not the DOM.
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    e.currentTarget.requestSubmit();
  };

  if (finished) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{registered.length === 1 ? "Evidência registrada" : "Evidências registradas"}</DialogTitle>
          <DialogDescription>O hash e a data de coleta não mudam mais.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <RegisteredList rows={registered} onOpen={onOpen} />
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="default" autoFocus />}>Concluir</DialogClose>
        </DialogFooter>
      </>
    );
  }

  return (
    <form className="contents" onSubmit={submit} onKeyDown={onKeyDown} aria-busy={busy}>
      <DialogHeader>
        <DialogTitle>Importar evidência</DialogTitle>
        <DialogDescription>O arquivo vai para o cofre com o hash SHA-256 e a data de coleta.</DialogDescription>
        <Tabs value={mode} onValueChange={(v) => changeMode(v as Mode)} className="mt-2">
          <SegmentedList aria-label="Como importar">
            <SegmentedTab value="files">Arquivos</SegmentedTab>
            <SegmentedTab value="text">Texto</SegmentedTab>
            <SegmentedTab value="reference">Só metadados</SegmentedTab>
          </SegmentedList>
        </Tabs>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        {mode === "files" && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <Button ref={chooseRef} disabled={busy} onClick={() => void addFiles(ipc.importFiles)}>
                <FilePlus2 /> {files.length === 0 ? "Escolher arquivos" : "Escolher mais"}
              </Button>
              {files.length === 0 && (
                <p className="text-sm text-muted-foreground">Um ou vários, até 200 MB cada. Os originais não mudam.</p>
              )}
            </div>
            {registered.length > 0 && <RegisteredList rows={registered} onOpen={onOpen} />}
            <ul className="flex flex-col">
              {files.map((item) => (
                <FileBlock
                  key={item.file.sha256}
                  item={item}
                  copy={copyOf(item.file.sha256)}
                  onChange={(patch) => patchFile(item.file.sha256, patch)}
                  onRemove={() => dropFile(item.file.sha256)}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          </>
        )}
        {mode === "text" && (
          <>
            <Field label="Texto">
              <Textarea
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setTextCopy(null);
                  setForceText(false);
                }}
                className="min-h-32 font-mono text-xs"
                placeholder="Cole o conteúdo como ele apareceu na fonte"
              />
            </Field>
            {textCopy && <CopyNotice copy={textCopy} force={forceText} onForce={setForceText} onOpen={onOpen} />}
          </>
        )}
        {mode !== "files" && (
          <EvidenceFields
            draft={draft}
            onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
            urlRequired={mode === "reference"}
          />
        )}
      </DialogBody>
      <DialogFooter>
        {error && (
          <p
            role="alert"
            className="mr-auto max-h-24 min-w-0 overflow-auto text-sm whitespace-pre-line text-destructive"
          >
            {error}
          </p>
        )}
        <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
        <Button type="submit" variant="default" disabled={busy || !ready}>
          {mode === "files" && pending.length > 1 ? `Registrar ${pending.length}` : "Registrar"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ImportDialog({
  open,
  onOpenChange,
  entities = [],
  investigationId = null,
  drops = 0,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** How many files were dropped on the window since it opened. */
  drops?: number;
} & Partial<EvidencePrefill>) {
  const navigate = useNavigate();
  const chooseRef = useRef<HTMLButtonElement>(null);
  return (
    // A click outside must not throw away a filled form.
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      {/* After a drop the button is busy and cannot take the focus. */}
      <DialogContent size="lg" initialFocus={drops > 0 ? undefined : chooseRef}>
        <ImportForm
          prefill={{ entities, investigationId }}
          drops={drops}
          chooseRef={chooseRef}
          onOpen={(id) => {
            onOpenChange(false);
            void navigate(evidenceHref(id));
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
