import {
  createContext,
  forwardRef,
  useContext,
  useId,
  type InputHTMLAttributes,
  type LabelHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";

interface FieldState {
  id: string;
  describedBy?: string;
  invalid?: boolean;
}

const FieldContext = createContext<FieldState | null>(null);

/**
 * Wiring a control inherits from the surrounding `Field`: the label's id, the
 * hint or error that describes it, and whether it is invalid.
 */
export function useFieldProps(own: { id?: string; "aria-describedby"?: string; "aria-invalid"?: unknown }) {
  const field = useContext(FieldContext);
  if (!field) return own as { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean };
  return {
    id: own.id ?? field.id,
    "aria-describedby": own["aria-describedby"] ?? field.describedBy,
    "aria-invalid": (own["aria-invalid"] as boolean | undefined) ?? field.invalid,
  };
}

const fieldBase = [
  "w-full rounded-md bg-sunken/60 px-2.5 text-sm text-foreground shadow-[inset_0_0_0_1px_var(--input)]",
  "placeholder:text-faint-foreground transition-shadow duration-(--dur-2)",
  "focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--ring),0_0_0_3px_color-mix(in_oklab,var(--foreground)_10%,transparent)]",
  "disabled:opacity-50 aria-invalid:shadow-[inset_0_0_0_1px_var(--destructive)]",
].join(" ");

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={cn(fieldBase, "h-8", className)} spellCheck={false} {...props} {...useFieldProps(props)} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        className={cn(fieldBase, "min-h-20 resize-y py-2 leading-relaxed", className)}
        {...props}
        {...useFieldProps(props)}
      />
    );
  },
);

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("text-xs font-medium text-muted-foreground", className)} {...props} />;
}

/** Label + control + optional hint/error, stacked and linked to each other. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const auto = useId();
  const id = htmlFor ?? auto;
  const note = error || hint;
  const noteId = `${id}-note`;
  return (
    <FieldContext.Provider value={{ id, describedBy: note ? noteId : undefined, invalid: error ? true : undefined }}>
      <div className={cn("flex flex-col gap-1.5", className)}>
        <Label htmlFor={id}>{label}</Label>
        {children}
        {note && (
          <p
            id={noteId}
            role={error ? "alert" : undefined}
            className={cn("text-xs", error ? "text-destructive" : "text-faint-foreground")}
          >
            {note}
          </p>
        )}
      </div>
    </FieldContext.Provider>
  );
}
