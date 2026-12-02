/** The open draft: its text, its saving and what the database says about it. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { useDb } from "@/app/query";
import type { ReportDoc } from "@/domain/report/doc";
import { userCtx } from "@/lib/db";
import { previewReport, type ReportPreview } from "@/repo/report-resolve";
import { validateReport, type ReportIssue } from "@/repo/report-validate";
import type { Report } from "@/repo/reports";
import { Draft, type SaveStatus } from "./draft";
import { showIssues } from "./issues";
import { fromEditor } from "./mapping";
import { appendSuggestions } from "./suggestions";

const PAUSE_MS = 600;

type Meta = ReportDoc["meta"];

/** The text after a pause in the typing. */
interface Settled {
  doc: ReportDoc;
  pm: PMNode;
}

export interface OpenDraft {
  draft: Draft;
  status: SaveStatus;
  meta: Meta;
  setMeta: (meta: Meta) => void;
  settled: Settled;
}

/** `report` is the stored one, read again whenever it changes. */
export function useDraft(report: Report, editor: Editor): OpenDraft {
  const [status, setStatus] = useState<SaveStatus>({ state: "saved", error: null });
  const [meta, setMetaState] = useState(report.doc.meta);
  const current = useRef(meta);
  const read = useCallback(
    (): Settled => ({ doc: fromEditor(editor.getJSON(), current.current), pm: editor.state.doc }),
    [editor],
  );
  const first = useRef(report);
  const draft = useMemo(
    () =>
      new Draft(userCtx(), first.current, {
        read: () => read().doc,
        append: (added) => editor.view.dispatch(appendSuggestions(editor.state, added)),
        onStatus: setStatus,
      }),
    [editor, read],
  );
  const [settled, setSettled] = useState(read);

  const settle = useCallback(() => {
    void draft.flush();
    try {
      setSettled(read());
    } catch {
      // The draft already says why this text cannot be stored.
    }
  }, [draft, read]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUpdate = () => {
      draft.touch();
      clearTimeout(timer);
      timer = setTimeout(settle, PAUSE_MS);
    };
    const save = () => void draft.flush();
    editor.on("update", onUpdate);
    window.addEventListener("blur", save);
    return () => {
      clearTimeout(timer);
      editor.off("update", onUpdate);
      window.removeEventListener("blur", save);
      save();
    };
  }, [draft, editor, settle]);

  useEffect(() => draft.absorb(report), [draft, report, status.state]);

  const setMeta = (next: Meta) => {
    current.current = next;
    setMetaState(next);
    draft.touch();
    settle();
  };
  return { draft, status, meta, setMeta, settled };
}

export interface LiveReport {
  issues: ReportIssue[] | undefined;
  preview: ReportPreview | undefined;
  error: Error | null;
}

const READ_TABLES = [
  "entity",
  "attribute",
  "relation",
  "note",
  "evidence",
  "source",
  "citation",
  "investigation",
  "investigation_evidence",
  "tool_run",
  "tool_result",
];

/** What the settled text shows and what the validator says, read again when the database changes. */
export function useLiveReport(reportId: string, editor: Editor, settled: Settled): LiveReport {
  const latest = useRef(settled);
  const { data, error, refetch } = useDb(
    ["report-live", reportId],
    async (db) => {
      const { doc, pm } = latest.current;
      const [issues, preview] = await Promise.all([validateReport(db, doc), previewReport(db, doc)]);
      return { pm, issues, preview };
    },
    READ_TABLES,
  );
  useEffect(() => {
    latest.current = settled;
    void refetch();
  }, [settled, refetch]);
  useEffect(() => {
    if (data?.pm === editor.state.doc) editor.view.dispatch(showIssues(editor.state, data.issues));
  }, [data, editor]);
  return { issues: data?.issues, preview: data?.preview, error };
}
