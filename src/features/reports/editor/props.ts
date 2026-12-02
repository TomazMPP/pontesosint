/** Keys, clicks and labels of the open text. */
import type { EditorProps, EditorView } from "@tiptap/pm/view";
import { openLink } from "@/lib/open-link";
import { editNode, insertNode } from "./actions";
import type { ReportView } from "./context";

function onKey(view: EditorView, event: KeyboardEvent, openDialog: ReportView["openDialog"], openLinkDialog: () => void) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return false;
  const key = event.key.toLowerCase();
  if (key === "enter" && !event.shiftKey) return editNode(view, openDialog);
  if (key === "k" && !event.shiftKey) {
    openLinkDialog();
    return true;
  }
  if (key === "e" && event.shiftKey) {
    insertNode(view, "citation", openDialog);
    return true;
  }
  return false;
}

/** A click on a link only moves the cursor; with Ctrl it opens in the system browser. */
function onLinkClick(_view: EditorView, event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!link) return false;
  event.preventDefault();
  if (event.type === "click" && (event.ctrlKey || event.metaKey)) void openLink(link.getAttribute("href") ?? "");
  return false;
}

export function editorProps(openDialog: ReportView["openDialog"], openLinkDialog: () => void): EditorProps {
  return {
    attributes: {
      "aria-label": "Texto do relatório",
      "aria-multiline": "true",
      spellcheck: "false",
      class: "report-prose",
    },
    handleKeyDown: (view, event) => onKey(view, event, openDialog, openLinkDialog),
    handleDOMEvents: { click: onLinkClick, auxclick: onLinkClick },
  };
}
