import { useCallback, useState } from "react";
import type { DialogRequest } from "./editor/context";

/** Which dialog of the editor is open. `request` and `version` outlive it, so it does not empty while closing. */
export function useDialogs() {
  const [open, setOpen] = useState<"node" | "link" | "meta" | "finalize" | "version" | null>(null);
  const [request, setRequest] = useState<DialogRequest | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const openNode = useCallback((next: DialogRequest) => {
    setRequest(next);
    setOpen("node");
  }, []);
  const openVersion = useCallback((next: number) => {
    setVersion(next);
    setOpen("version");
  }, []);
  const openLink = useCallback(() => setOpen("link"), []);
  return {
    open,
    request,
    version,
    openNode,
    openVersion,
    openLink,
    openMeta: () => setOpen("meta"),
    openFinalize: () => setOpen("finalize"),
    close: () => setOpen(null),
  };
}
