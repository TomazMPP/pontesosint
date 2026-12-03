import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Button as BaseButton } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium select-none",
    "transition-[background-color,box-shadow,color,opacity] duration-(--dur-2) ease-out",
    "disabled:pointer-events-none disabled:opacity-45 data-disabled:pointer-events-none data-disabled:opacity-45",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  ],
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-e1 hover:opacity-90 active:opacity-80",
        secondary:
          "bg-card text-foreground shadow-[var(--e1),var(--top)] hover:bg-accent active:bg-accent/80 data-popup-open:bg-accent",
        ghost:
          "text-muted-foreground hover:bg-accent hover:text-foreground active:bg-accent/80 data-popup-open:bg-accent data-popup-open:text-foreground",
        outline: "border border-border-strong bg-transparent hover:bg-accent",
        destructive:
          "bg-destructive text-white shadow-e1 hover:opacity-90 active:opacity-80 dark:text-background",
        link: "h-auto px-0 text-foreground underline-offset-4 hover:underline",
      },
      size: {
        xs: "h-6 px-2 text-xs",
        sm: "h-7 px-2.5 text-sm",
        md: "h-8 px-3 text-sm",
        lg: "h-9 px-4 text-base",
        icon: "size-7",
        "icon-sm": "size-6 rounded-sm",
      },
    },
    defaultVariants: { variant: "secondary", size: "sm" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /**
   * Keeps the button in the tab order while `disabled`: inert, marked
   * `aria-disabled`, so a screen reader still reaches it and hears why it is
   * off from its `aria-describedby`. Other buttons leave the tab order.
   */
  focusableWhenDisabled?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, type = "button", focusableWhenDisabled, ...props },
  ref,
) {
  const classes = cn(buttonVariants({ variant, size }), className);
  // Base UI blocks the clicks and keys of a button it keeps focusable.
  if (focusableWhenDisabled) {
    return <BaseButton ref={ref} type={type} className={classes} focusableWhenDisabled {...props} />;
  }
  return <button ref={ref} type={type} className={classes} {...props} />;
});
