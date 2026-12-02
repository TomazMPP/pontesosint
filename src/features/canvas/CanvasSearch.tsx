/** Finds something on the canvas, selects it and brings it into view. */
import { useState } from "react";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import { normalizeText } from "@/domain/normalize";
import type { CanvasData } from "@/repo/canvas";
import { pickerInput, pickerItem, pickerList } from "@/components/domain/picker-styles";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { canvasRoot, type CanvasCommands } from "./commands";
import { nodeKindLabel, nodeTitle } from "./view";

const LIMIT = 60;

export function CanvasSearch({ data, commands }: { data: CanvasData; commands: CanvasCommands }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip content="Buscar no canvas">
        <PopoverTrigger render={<Button size="icon" variant="ghost" aria-label="Buscar no canvas" />}>
          <Search />
        </PopoverTrigger>
      </Tip>
      <PopoverContent finalFocus={canvasRoot} className="w-[340px] max-w-[calc(100vw-1rem)] p-0">
        <SearchList
          data={data}
          onPick={(id) => {
            commands.selectNodes([id]);
            commands.focusNodes([id]);
            const view = commands.viewOf(id);
            if (view) commands.inspect(view);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function SearchList({ data, onPick }: { data: CanvasData; onPick: (nodeId: string) => void }) {
  const [query, setQuery] = useState("");
  const q = normalizeText(query);
  const found = data.nodes.filter((n) => !q || normalizeText(nodeTitle(n)).includes(q)).slice(0, LIMIT);
  return (
    <Command shouldFilter={false} loop label="Buscar no canvas">
      <Command.Input
        autoFocus
        value={query}
        onValueChange={setQuery}
        placeholder="Nome do item"
        className={pickerInput}
      />
      <Command.List className={pickerList}>
        <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
          Nada com esse nome no canvas.
        </Command.Empty>
        {found.map((n) => (
          <Command.Item key={n.id} value={n.id} onSelect={() => onPick(n.id)} className={pickerItem}>
            <span className="min-w-0 flex-1 truncate">{nodeTitle(n)}</span>
            <span className="shrink-0 text-2xs text-faint-foreground">{nodeKindLabel(n)}</span>
          </Command.Item>
        ))}
      </Command.List>
    </Command>
  );
}
