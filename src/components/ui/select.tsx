import { Select as S } from "@base-ui/react/select";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFieldProps } from "./input";
import { menuItem, popupSurface } from "./overlay";

export interface SelectOption<V extends string = string> {
  value: V;
  label: string;
  hint?: string;
}

/** Single-value select with a fixed option list. */
export function Select<V extends string>({
  value,
  onValueChange,
  options,
  placeholder = "Selecionar",
  className,
  disabled,
  id,
  "aria-label": ariaLabel,
}: {
  value: V | null;
  onValueChange: (value: V) => void;
  options: readonly SelectOption<V>[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
}) {
  const field = useFieldProps({ id });
  return (
    <S.Root
      items={options as SelectOption<V>[]}
      value={value}
      onValueChange={(v) => {
        if (v != null) onValueChange(v as V);
      }}
      disabled={disabled}
    >
      <S.Trigger
        {...field}
        aria-label={ariaLabel}
        className={cn(
          "flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md bg-sunken/60 pr-1.5 pl-2.5 text-sm shadow-[inset_0_0_0_1px_var(--input)] select-none",
          "hover:bg-accent data-popup-open:bg-accent focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--ring)] data-disabled:opacity-50",
          className,
        )}
      >
        <S.Value className="truncate data-placeholder:text-faint-foreground" placeholder={placeholder} />
        <S.Icon className="text-faint-foreground">
          <ChevronsUpDown className="size-3.5" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Positioner sideOffset={4} className="z-50 outline-none select-none" alignItemWithTrigger={false}>
          <S.Popup className={cn(popupSurface, "min-w-(--anchor-width)")}>
            <S.List className="max-h-[min(320px,var(--available-height))] overflow-y-auto p-1">
              {options.map((o) => (
                <S.Item key={o.value} value={o.value} className={cn(menuItem, "pr-7")}>
                  <S.ItemText className="truncate">{o.label}</S.ItemText>
                  {o.hint && <span className="ml-auto text-2xs text-faint-foreground">{o.hint}</span>}
                  <S.ItemIndicator className="absolute right-2">
                    <Check className="size-3.5 text-foreground!" />
                  </S.ItemIndicator>
                </S.Item>
              ))}
            </S.List>
          </S.Popup>
        </S.Positioner>
      </S.Portal>
    </S.Root>
  );
}
