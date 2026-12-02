/** What can be done with the selected nodes. Also the way to link two of them with the keyboard. */
import { Group, Palette, Pin, PinOff, Spline, Trash2, Ungroup, type LucideIcon } from "lucide-react";
import { COLOR_TOKENS, type ColorToken } from "@/domain/canvas";
import { ENTITY_TYPE_LABEL, type EntityType } from "@/domain/model";
import type { CanvasNodeView } from "@/repo/canvas";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/misc";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { canvasRoot, type CanvasCommands } from "./commands";
import { colorVar } from "./view";

const colorLabel = (token: ColorToken) =>
  token === "neutral" ? "Neutro" : ENTITY_TYPE_LABEL[token.slice("cat-".length) as EntityType];

export function SelectionBar({ views, commands }: { views: CanvasNodeView[]; commands: CanvasCommands }) {
  const ids = views.map((v) => v.id);
  const pinned = views.every((v) => v.pinned);
  const grouped = views.some((v) => v.kind === "group" || v.parent_id);
  const canGroup = views.some((v) => v.kind !== "group");
  const link = () => {
    const box = canvasRoot()?.getBoundingClientRect();
    if (box) commands.link(ids[0], ids[1], { x: box.x + box.width / 2, y: box.y + box.height / 3 });
  };
  return (
    <div
      role="toolbar"
      aria-label="Ações da seleção"
      className="flex flex-wrap items-center justify-center gap-0.5 rounded-lg bg-popover p-1 shadow-[var(--e2),var(--top)]"
    >
      <span className="tabular px-1.5 text-xs text-muted-foreground" aria-live="polite">
        {ids.length === 1 ? "1 selecionado" : `${ids.length} selecionados`}
      </span>
      <Action icon={pinned ? PinOff : Pin} label={pinned ? "Soltar" : "Fixar"} shortcut="P" onClick={() => commands.togglePin(ids)} />
      {canGroup && <Action icon={Group} label="Agrupar" shortcut="Ctrl+G" onClick={() => commands.startGroup(ids)} />}
      {grouped && <Action icon={Ungroup} label="Desagrupar" shortcut="Ctrl+Shift+G" onClick={() => commands.ungroup(ids)} />}
      <ColorPicker onPick={(color) => commands.setColor(ids, color)} />
      {ids.length === 2 && <Action icon={Spline} label="Ligar os dois" onClick={link} />}
      <Separator vertical className="mx-0.5 h-4" />
      <Action icon={Trash2} label="Remover do canvas" shortcut="Del" onClick={() => commands.remove(ids)} />
    </div>
  );
}

function Action({
  icon: Icon,
  label,
  shortcut,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  onClick: () => void;
}) {
  return (
    <Tip content={label} shortcut={shortcut} side="top">
      <Button size="icon" variant="ghost" aria-label={label} onClick={onClick}>
        <Icon />
      </Button>
    </Tip>
  );
}

function ColorPicker({ onPick }: { onPick: (color: ColorToken) => void }) {
  return (
    <Popover>
      <Tip content="Cor" side="top">
        <PopoverTrigger render={<Button size="icon" variant="ghost" aria-label="Cor" />}>
          <Palette />
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="top" align="center" finalFocus={canvasRoot} className="grid grid-cols-7 gap-1 p-2">
        {COLOR_TOKENS.map((token) => (
          <Tip key={token} content={colorLabel(token)} side="top">
            <PopoverClose
              aria-label={colorLabel(token)}
              className="flex size-7 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:bg-accent"
              onClick={() => onPick(token)}
            >
              <span className="size-4 rounded-full" style={{ background: colorVar(token) }} />
            </PopoverClose>
          </Tip>
        ))}
      </PopoverContent>
    </Popover>
  );
}
