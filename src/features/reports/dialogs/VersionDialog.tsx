import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VersionView } from "../VersionView";

interface Props {
  reportId: string;
  /** Stays set while the dialog closes, so its content does not vanish first. */
  version: number | null;
  open: boolean;
  onClose: () => void;
}

export function VersionDialog({ reportId, version, open, onClose }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Versão {version}</DialogTitle>
          <DialogDescription>Como foi finalizada. Não muda com a base.</DialogDescription>
        </DialogHeader>
        <DialogBody className="pb-5">
          {version !== null && <VersionView reportId={reportId} version={version} />}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
