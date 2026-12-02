import { toast } from "@/components/ui/toast";
import { userCtx } from "@/lib/db";
import { ipc } from "@/lib/ipc";
import { createScanStore } from "./scan-store";

/** The scan of this window. */
export const useScan = createScanStore({
  ctx: userCtx(),
  ipc,
  onEnd: ({ ok, message }) => {
    if (ok) toast.show(message);
    else toast.error("A busca por nome de usuário falhou", message);
  },
});
