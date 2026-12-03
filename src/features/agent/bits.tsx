/** Small pieces the agent screens share. */
import { useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { errorText } from "./format";

export function PanelHeader({ title, onBack, children }: { title: string; onBack?: () => void; children?: ReactNode }) {
  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
      {onBack && (
        <Tip content="Sessões">
          <Button size="icon-sm" variant="ghost" aria-label="Voltar para as sessões" onClick={onBack}>
            <ArrowLeft />
          </Button>
        </Tip>
      )}
      <h2 className={cn("min-w-0 flex-1 truncate text-sm font-medium", !onBack && "pl-1")}>{title}</h2>
      {children}
    </header>
  );
}

export function ErrorLine({ error }: { error: unknown }) {
  return (
    <p role="alert" className="p-4 text-sm text-destructive">
      {errorText(error)}
    </p>
  );
}

/**
 * One line that opens. Native, so the keyboard works by itself. What is inside
 * mounts when it opens. The chevron follows its own state, not `group-open`: a
 * disclosure inside an open one would turn too.
 */
export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  className,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className={cn("min-w-0", className)}>
      <summary className="flex min-h-7 cursor-default list-none items-center gap-1.5 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)] [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 transition-transform duration-(--dur-2) motion-reduce:transition-none",
            open && "rotate-90",
          )}
          aria-hidden
        />
        {summary}
      </summary>
      {open && <div className="flex min-w-0 flex-col gap-2 pt-1 pb-2 pl-5">{children}</div>}
    </details>
  );
}

/** Text exactly as it is: from outside, from the base or from the log. */
export function Verbatim({ text, label, className }: { text: string; label: string; className?: string }) {
  return (
    <pre
      tabIndex={0}
      aria-label={label}
      className={cn(
        "selectable max-h-72 overflow-y-auto rounded-md bg-sunken px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
        className,
      )}
    >
      {text}
    </pre>
  );
}

export function Caption({ children }: { children: ReactNode }) {
  return <h4 className="text-xs font-medium text-muted-foreground">{children}</h4>;
}

export function CheckRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 shrink-0 accent-foreground"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        {label}
        {hint && <span className="text-xs text-faint-foreground">{hint}</span>}
      </span>
    </label>
  );
}
