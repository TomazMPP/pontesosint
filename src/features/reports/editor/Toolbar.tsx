/** Formatting and insertion. Everything here also has a place on the keyboard. */
import type { ReactNode } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  ChevronDown,
  Clock,
  Code,
  IdCard,
  Image,
  Italic,
  Link,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Redo2,
  Scale,
  Strikethrough,
  Table2,
  TextQuote,
  Underline,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menu";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { insertNode } from "./actions";
import { moveBlock } from "./blocks";
import type { DialogKind, ReportView } from "./context";

const MARKS: { name: string; label: string; shortcut: string; icon: LucideIcon }[] = [
  { name: "bold", label: "Negrito", shortcut: "Ctrl B", icon: Bold },
  { name: "italic", label: "Itálico", shortcut: "Ctrl I", icon: Italic },
  { name: "underline", label: "Sublinhado", shortcut: "Ctrl U", icon: Underline },
  { name: "strike", label: "Tachado", shortcut: "Ctrl Shift S", icon: Strikethrough },
  { name: "code", label: "Código no texto", shortcut: "Ctrl E", icon: Code },
];

const HEADINGS = [1, 2, 3] as const;

const INSERTS: { kind: DialogKind; label: string; icon: LucideIcon; shortcut?: string }[] = [
  { kind: "citation", label: "Citação", icon: TextQuote, shortcut: "Ctrl Shift E" },
  { kind: "entityCard", label: "Cartão de entidade", icon: IdCard },
  { kind: "timeline", label: "Linha do tempo", icon: Clock },
  { kind: "evidenceTable", label: "Tabela de evidências", icon: Table2 },
  { kind: "keyJudgment", label: "Julgamento-chave", icon: Scale },
  { kind: "graphImage", label: "Imagem do grafo", icon: Image },
];

function styleLabel(editor: Editor): string {
  if (editor.isActive("codeBlock")) return "Código";
  const level = HEADINGS.find((l) => editor.isActive("heading", { level: l }));
  return level ? `Título ${level}` : "Texto";
}

interface ToolProps {
  label: string;
  shortcut?: string;
  icon: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

function Tool({ label, shortcut, icon: Icon, active, disabled, onClick }: ToolProps) {
  return (
    <Tip content={label} shortcut={shortcut}>
      <Button
        size="icon"
        variant="ghost"
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        className={cn(active && "bg-accent text-foreground")}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
      >
        <Icon />
      </Button>
    </Tip>
  );
}

interface Props {
  editor: Editor;
  openDialog: ReportView["openDialog"];
  onLink: () => void;
  /** Controls of the page, at the end of the bar. */
  children?: ReactNode;
}

export function Toolbar({ editor, openDialog, onLink, children }: Props) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: styleLabel(e),
      marks: MARKS.filter((m) => e.isActive(m.name)).map((m) => m.name),
      link: e.isActive("link"),
      bulletList: e.isActive("bulletList"),
      orderedList: e.isActive("orderedList"),
      blockquote: e.isActive("blockquote"),
      undo: e.can().undo(),
      redo: e.can().redo(),
      up: moveBlock(e.state, -1) !== null,
      down: moveBlock(e.state, 1) !== null,
    }),
  });
  const toText = () => editor.view.dom;
  const chain = () => editor.chain().focus();
  const move = (direction: -1 | 1) => {
    const tr = moveBlock(editor.state, direction);
    if (tr) editor.view.dispatch(tr);
    editor.view.focus();
  };

  return (
    <div
      role="group"
      aria-label="Formatação"
      className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-border px-4 py-1.5"
    >
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" className="w-24 justify-between" />}>
          {state.style} <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent finalFocus={toText}>
          <DropdownMenuItem shortcut="Ctrl Alt 0" onClick={() => editor.commands.setParagraph()}>
            Texto
          </DropdownMenuItem>
          {HEADINGS.map((level) => (
            <DropdownMenuItem
              key={level}
              shortcut={`Ctrl Alt ${level}`}
              onClick={() => editor.commands.setHeading({ level })}
            >
              Título {level}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem shortcut="Ctrl Alt C" onClick={() => editor.commands.setCodeBlock()}>
            Código
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {MARKS.map(({ name, ...mark }) => (
        <Tool
          key={name}
          {...mark}
          active={state.marks.includes(name)}
          onClick={() => chain().toggleMark(name).run()}
        />
      ))}
      <Tool label="Link" shortcut="Ctrl K" icon={Link} active={state.link} onClick={onLink} />
      <Tool
        label="Lista"
        shortcut="Ctrl Shift 8"
        icon={List}
        active={state.bulletList}
        onClick={() => chain().toggleBulletList().run()}
      />
      <Tool
        label="Lista numerada"
        shortcut="Ctrl Shift 7"
        icon={ListOrdered}
        active={state.orderedList}
        onClick={() => chain().toggleOrderedList().run()}
      />
      <Tool
        label="Trecho citado"
        shortcut="Ctrl Shift B"
        icon={Quote}
        active={state.blockquote}
        onClick={() => chain().toggleBlockquote().run()}
      />
      <Tool label="Linha divisória" icon={Minus} onClick={() => chain().setHorizontalRule().run()} />
      <Tool label="Mover para cima" shortcut="Alt ↑" icon={ArrowUp} disabled={!state.up} onClick={() => move(-1)} />
      <Tool label="Mover para baixo" shortcut="Alt ↓" icon={ArrowDown} disabled={!state.down} onClick={() => move(1)} />
      <Tool
        label="Desfazer"
        shortcut="Ctrl Z"
        icon={Undo2}
        disabled={!state.undo}
        onClick={() => chain().undo().run()}
      />
      <Tool
        label="Refazer"
        shortcut="Ctrl Shift Z"
        icon={Redo2}
        disabled={!state.redo}
        onClick={() => chain().redo().run()}
      />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button className="ml-1" />}>
          <Plus /> Inserir
        </DropdownMenuTrigger>
        <DropdownMenuContent finalFocus={toText}>
          {INSERTS.map(({ kind, label, icon: Icon, shortcut }) => (
            <DropdownMenuItem key={kind} shortcut={shortcut} onClick={() => insertNode(editor.view, kind, openDialog)}>
              <Icon /> {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {children && <div className="ml-auto flex items-center gap-1">{children}</div>}
    </div>
  );
}
