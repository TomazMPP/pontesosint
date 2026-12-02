import type { ReactNode } from "react";
import { Toast } from "@base-ui/react/toast";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Global manager so non-React code (mutations, the agent runtime) can notify. */
export const toastManager = Toast.createToastManager();

type ToastKind = "default" | "error";

export const toast = {
  show(title: string, description?: string) {
    return toastManager.add({ title, description, data: { kind: "default" satisfies ToastKind } });
  },
  error(title: string, error?: unknown) {
    const description = error == null ? undefined : error instanceof Error ? error.message : String(error);
    return toastManager.add({ title, description, timeout: 8000, data: { kind: "error" satisfies ToastKind } });
  },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <Toast.Provider toastManager={toastManager} timeout={4000} limit={4}>
      {children}
      <Toast.Portal>
        <Toast.Viewport className="fixed right-4 bottom-4 z-[70] flex w-[340px] flex-col-reverse gap-2 outline-none">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((t) => {
    const kind = (t.data as { kind?: ToastKind } | undefined)?.kind ?? "default";
    return (
      <Toast.Root
        key={t.id}
        toast={t}
        className={cn(
          "relative rounded-lg bg-popover shadow-[var(--e3),var(--top)] select-none",
          "transition-[opacity,translate] duration-(--dur-3) ease-out data-starting-style:translate-y-2 data-starting-style:opacity-0 data-ending-style:opacity-0 data-limited:opacity-0",
        )}
      >
        <Toast.Content className="flex items-start gap-3 py-2.5 pr-9 pl-3">
          {kind === "error" && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden />}
          <div className="flex min-w-0 flex-col gap-0.5">
            <Toast.Title className="text-sm font-medium" />
            <Toast.Description className="selectable text-xs break-words text-muted-foreground" />
          </div>
          <Toast.Close
            aria-label="Fechar"
            className="absolute top-2 right-2 inline-flex size-5 items-center justify-center rounded-sm text-faint-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" />
          </Toast.Close>
        </Toast.Content>
      </Toast.Root>
    );
  });
}
