/** The open draft: text, outline, findings, versions and what can be done with it. */
import { useMemo, useState, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useAction } from "@/app/query";
import { Page } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { userCtx } from "@/lib/db";
import { blockers, type ReportIssue } from "@/repo/report-validate";
import { DRAFT, finalizeReport, type Report, type ReportFormat } from "@/repo/reports";
import { FinalizeDialog } from "./dialogs/FinalizeDialog";
import { LinkDialog } from "./dialogs/LinkDialog";
import { MetaDialog } from "./dialogs/MetaDialog";
import { NodeDialog } from "./dialogs/NodeDialog";
import { VersionDialog } from "./dialogs/VersionDialog";
import { goTo, setLink } from "./editor/actions";
import { ReportViewContext } from "./editor/context";
import "./editor/editor.css";
import { reportExtensions } from "./editor/extensions";
import { issuePosition } from "./editor/issues";
import { toEditor } from "./editor/mapping";
import { outline } from "./editor/outline";
import { editorProps } from "./editor/props";
import { Toolbar } from "./editor/Toolbar";
import { useDraft, useLiveReport } from "./editor/useDraft";
import { VIEWS } from "./editor/views";
import { useExport } from "./ExportItems";
import { ExportMenu } from "./ExportMenu";
import { MoreMenu } from "./MoreMenu";
import { IssuePanel, issueSummary } from "./panels/IssuePanel";
import { OutlinePanel } from "./panels/OutlinePanel";
import { PanelPopover } from "./panels/PanelPopover";
import { VersionsPanel } from "./panels/VersionsPanel";
import { ReportHeader } from "./ReportHeader";
import { SAVE_LABEL, SaveBar } from "./SaveState";
import { useDialogs } from "./useDialogs";

interface Props {
  report: Report;
  /** Opens the stored report again, dropping what is on screen. */
  onReload: () => void;
}

export function ReportEditor({ report, onReload }: Props) {
  const { id, investigation_id: investigationId } = report;
  const dialogs = useDialogs();
  const { openNode, openLink, openVersion } = dialogs;
  const [options] = useState(() => ({
    extensions: reportExtensions(VIEWS),
    content: toEditor(report.doc),
    editorProps: editorProps(openNode, openLink),
  }));
  const editor = useEditor(options);
  const { draft, status, meta, setMeta, settled } = useDraft(report, editor);
  const live = useLiveReport(id, editor, settled);
  const sections = useEditorState({ editor, selector: ({ editor: e }) => outline(e.state.doc) });
  const view = useMemo(
    () => ({ investigationId, preview: live.preview, openDialog: openNode }),
    [investigationId, live.preview, openNode],
  );

  const save = async () => {
    if (!(await draft.flush())) throw new Error(draft.status.error ?? "O texto na tela não foi salvo.");
  };
  const { mutate: exportFile, isPending: writing } = useExport(id);
  const { mutate: exportDraft, isPending: saving } = useAction(
    async (format: ReportFormat) => {
      await save();
      exportFile({ version: DRAFT, format });
    },
    { error: "Não foi possível exportar" },
  );

  const toText = () => editor.view.dom;
  const go = (pos: number) => goTo(editor.view, pos);
  const goToIssue = (issue: ReportIssue, index: number) => {
    const pos = issuePosition(editor.state, issue, index);
    if (pos !== null) go(pos);
  };
  const { issues = [] } = live;
  const blocking = blockers(issues);
  const blocked = blocking.length > 0 && {
    reason: `O rascunho não pode ser exportado: ${issueSummary(blocking)}.`,
    onShow: () => goToIssue(blocking[0], issues.indexOf(blocking[0])),
  };

  const outlinePanel = (done: () => void): ReactNode => (
    <OutlinePanel
      items={sections}
      onGo={(pos) => {
        done();
        go(pos);
      }}
    />
  );
  const issuePanel = (done: () => void): ReactNode => (
    <IssuePanel
      live={live}
      onGo={(issue, index) => {
        done();
        goToIssue(issue, index);
      }}
    />
  );
  const versionsPanel = (done: () => void): ReactNode => (
    <VersionsPanel
      reportId={id}
      onOpen={(version) => {
        done();
        openVersion(version);
      }}
    />
  );
  const stay = () => {};

  return (
    <ReportViewContext value={view}>
      <Page className="@container">
        <ReportHeader report={report} title={meta.title} state={`Rascunho. ${SAVE_LABEL[status.state]}`}>
          <ExportMenu
            pending={saving || writing}
            onExport={(format) => exportDraft(format)}
            blocked={blocked || undefined}
            returnFocus={toText}
          />
          <Button variant="default" onClick={dialogs.openFinalize}>
            Finalizar
          </Button>
          <MoreMenu reportId={id} onEditMeta={dialogs.openMeta} beforeDelete={save} />
        </ReportHeader>
        <SaveBar draft={draft} status={status} onReload={onReload} />
        <div className="flex min-h-0 flex-1">
          <aside className="hidden w-52 shrink-0 overflow-y-auto border-r border-border @5xl:block">
            {outlinePanel(stay)}
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <Toolbar editor={editor} openDialog={openNode} onLink={openLink}>
              <PanelPopover label="Seções" returnFocus={toText} className="@5xl:hidden">
                {outlinePanel}
              </PanelPopover>
              <PanelPopover label="Verificação" returnFocus={toText} className="@3xl:hidden">
                {issuePanel}
              </PanelPopover>
              <PanelPopover label="Versões" className="@3xl:hidden">
                {versionsPanel}
              </PanelPopover>
            </Toolbar>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
              <EditorContent editor={editor} className="mx-auto max-w-[760px]" />
            </div>
          </div>
          <aside aria-label="Verificação e versões" className="hidden w-80 shrink-0 border-l border-border @3xl:flex">
            <Tabs defaultValue="issues" className="flex min-w-0 flex-1 flex-col">
              <TabsList>
                <TabsTab value="issues">Verificação</TabsTab>
                <TabsTab value="versions">Versões</TabsTab>
              </TabsList>
              <TabsPanel value="issues" className="overflow-y-auto">
                {issuePanel(stay)}
              </TabsPanel>
              <TabsPanel value="versions" className="overflow-y-auto">
                {versionsPanel(stay)}
              </TabsPanel>
            </Tabs>
          </aside>
        </div>
      </Page>
      <NodeDialog
        request={dialogs.request}
        open={dialogs.open === "node"}
        onClose={dialogs.close}
        returnFocus={toText}
      />
      <LinkDialog
        open={dialogs.open === "link"}
        onClose={dialogs.close}
        returnFocus={toText}
        current={(editor.getAttributes("link").href as string | undefined) ?? ""}
        onSubmit={(href) => setLink(editor, href)}
      />
      <MetaDialog open={dialogs.open === "meta"} onClose={dialogs.close} meta={meta} onSubmit={setMeta} />
      <FinalizeDialog
        open={dialogs.open === "finalize"}
        onClose={dialogs.close}
        issues={live.issues}
        onFinalize={async (note) => {
          await save();
          await finalizeReport(userCtx(), id, draft.seen, note.trim() || undefined);
        }}
      />
      <VersionDialog
        reportId={id}
        version={dialogs.version}
        open={dialogs.open === "version"}
        onClose={dialogs.close}
      />
    </ReportViewContext>
  );
}
