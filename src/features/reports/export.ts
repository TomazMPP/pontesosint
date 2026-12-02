/** Exports one report to a file the person chooses and records what left. */
import { ipc, type StoredBlob } from "@/lib/ipc";
import { toHtml } from "@/domain/report/html";
import { exportName, type IRBlock, type ReportIR } from "@/domain/report/ir";
import { toMarkdown } from "@/domain/report/markdown";
import type { Ctx } from "@/repo/core";
import { exportIr, recordExport, type ReportFormat } from "@/repo/reports";

function imageHashes(blocks: IRBlock[]): string[] {
  return blocks.flatMap((b) => {
    if (b.type === "image") return [b.sha256];
    if (b.type === "list") return b.items.flatMap(imageHashes);
    return b.type === "quote" ? imageHashes(b.blocks) : [];
  });
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function readImages(ir: ReportIR): Promise<Map<string, string>> {
  const hashes = new Set(ir.sections.flatMap((s) => imageHashes(s.blocks)));
  const images = new Map<string, string>();
  for (const sha256 of hashes) images.set(sha256, base64(new Uint8Array(await ipc.readBlob(sha256))));
  return images;
}

/** Writes the file. `null` when the person closed the save dialog. */
async function write(ir: ReportIR, format: ReportFormat): Promise<StoredBlob | null> {
  const name = exportName(ir);
  if (format === "pdf") return ipc.reportExportPdf(ir, name);
  const text = format === "md" ? toMarkdown(ir) : toHtml(ir, await readImages(ir));
  return ipc.reportSaveFile(text, format, name);
}

/** `version` 0 is the draft. Returns `false` when the person cancelled. */
export async function exportReport(
  ctx: Ctx,
  reportId: string,
  version: number,
  format: ReportFormat,
): Promise<boolean> {
  const file = await write(await exportIr(ctx.db, reportId, version), format);
  if (!file) return false;
  await recordExport(ctx, { reportId, version, format, sha256: file.sha256 });
  return true;
}
