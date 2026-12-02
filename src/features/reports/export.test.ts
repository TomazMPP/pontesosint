import { beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "@/lib/ipc";
import type { ReportIR } from "@/domain/report/ir";
import { createReport, DRAFT, finalizeReport, listExports, saveDraft, type Report } from "@/repo/reports";
import { reportFixture, type Fixture } from "@/repo/report-testing";
import { exportReport } from "./export";

vi.mock("@/lib/ipc", () => ({
  ipc: { readBlob: vi.fn(), reportExportPdf: vi.fn(), reportSaveFile: vi.fn() },
}));

const PNG = "d".repeat(64);
const saved = { sha256: "e".repeat(64), size: 10 };

let f: Fixture;
let report: Report;

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(ipc.reportExportPdf).mockResolvedValue(saved);
  vi.mocked(ipc.reportSaveFile).mockResolvedValue(saved);
  f = await reportFixture();
  report = await createReport(f.user, { investigationId: f.investigation.id, title: "Perfil: Ana" });
});

const exported = async () => (await listExports(f.db, report.id)).map((e) => [e.version, e.format, e.sha256]);

describe("exporting", () => {
  it("writes Markdown and HTML from the same content, and records them", async () => {
    expect(await exportReport(f.user, report.id, DRAFT, "md")).toBe(true);
    expect(await exportReport(f.user, report.id, DRAFT, "html")).toBe(true);
    const [md, html] = vi.mocked(ipc.reportSaveFile).mock.calls;
    expect(md).toEqual([expect.stringMatching(/^\*\*RASCUNHO\*\*/), "md", "RASCUNHO-Perfil-Ana"]);
    expect(html).toEqual([expect.stringMatching(/^<!doctype html>/i), "html", "RASCUNHO-Perfil-Ana"]);
    expect(await exported()).toEqual(
      expect.arrayContaining([
        [DRAFT, "md", saved.sha256],
        [DRAFT, "html", saved.sha256],
      ]),
    );
  });

  it("sends the resolved version to the PDF renderer", async () => {
    const version = await finalizeReport(f.user, report.id, report.updated_at);
    await exportReport(f.user, report.id, version, "pdf");
    const [ir, name] = vi.mocked(ipc.reportExportPdf).mock.calls[0];
    expect(ir).toMatchObject({ reportId: report.id, version, draft: false } satisfies Partial<ReportIR>);
    expect(name).toBe("Perfil-Ana-v1");
    expect(await exported()).toEqual([[version, "pdf", saved.sha256]]);
  });

  it("records nothing when the person cancels or the write fails", async () => {
    vi.mocked(ipc.reportExportPdf).mockResolvedValue(null);
    expect(await exportReport(f.user, report.id, DRAFT, "pdf")).toBe(false);
    vi.mocked(ipc.reportSaveFile).mockRejectedValue(new Error("disco cheio"));
    await expect(exportReport(f.user, report.id, DRAFT, "md")).rejects.toThrow("disco cheio");
    expect(await exported()).toEqual([]);
  });

  it("puts the images of the vault inside the HTML", async () => {
    const doc = structuredClone(report.doc);
    doc.content.content.find((s) => s.attrs.key === "graph")!.content = [
      {
        type: "graphImage",
        attrs: { canvasId: "c1", viewport: { x: 0, y: 0, zoom: 1 }, assetSha256: PNG, caption: "Rede" },
      },
    ];
    await saveDraft(f.user, report.id, doc, report.updated_at);
    vi.mocked(ipc.readBlob).mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    await exportReport(f.user, report.id, DRAFT, "html");
    expect(vi.mocked(ipc.readBlob).mock.calls).toEqual([[PNG]]);
    expect(vi.mocked(ipc.reportSaveFile).mock.calls[0][0]).toContain("data:image/png;base64,AQID");
  });
});
