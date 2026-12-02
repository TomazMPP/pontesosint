/** Saving an open draft. Every write says which stored report it replaces. */
import { canonicalJson } from "@/domain/report/canonical";
import type { ReportDoc } from "@/domain/report/doc";
import { ConflictError, type Ctx } from "@/repo/core";
import { addedSuggestions, getReport, saveDraft, type AddedSuggestion, type Report } from "@/repo/reports";

export type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";

export interface SaveStatus {
  state: SaveState;
  /** Why the last save failed. */
  error: string | null;
}

interface Screen {
  /** The document on screen. Throws when it is not a report document. */
  read: () => ReportDoc;
  /** Puts suggestions written elsewhere into the document on screen. */
  append: (added: AddedSuggestion[]) => void;
  onStatus: (status: SaveStatus) => void;
}

export class Draft {
  status: SaveStatus = { state: "saved", error: null };
  /** `updated_at` of the stored report this draft replaces. */
  seen: string;

  private readonly ctx: Ctx;
  private readonly id: string;
  private readonly screen: Screen;
  /** The stored document, to tell what another writer added. */
  private base: ReportDoc;
  /** The document on screen when it was last the same as the stored one. */
  private saved: string;
  private touches = 0;
  private writing = false;
  private queue: Promise<boolean> = Promise.resolve(true);

  constructor(ctx: Ctx, report: Report, screen: Screen) {
    this.ctx = ctx;
    this.id = report.id;
    this.screen = screen;
    this.seen = report.updated_at;
    this.base = report.doc;
    this.saved = canonicalJson(screen.read());
  }

  /** The document on screen changed. */
  touch() {
    this.touches++;
    if (this.status.state !== "conflict") this.set("dirty");
  }

  /** Saves what is on screen now. `false` when it was not saved. */
  flush(): Promise<boolean> {
    const { touches } = this;
    let doc: ReportDoc;
    try {
      doc = this.screen.read();
    } catch (e) {
      return Promise.resolve(this.fail(e));
    }
    this.queue = this.queue.then(() => this.save(doc, touches)).catch((e: unknown) => this.fail(e));
    return this.queue;
  }

  /** The stored report as it is now; another writer may have changed it. */
  absorb(stored: Report) {
    if (this.writing || this.status.state === "conflict" || stored.updated_at <= this.seen) return;
    this.take(stored);
  }

  /** Ends a conflict: what is on screen replaces what is stored. */
  async keepMine(): Promise<boolean> {
    const stored = await getReport(this.ctx.db, this.id);
    if (!stored) return false;
    this.seen = stored.updated_at;
    this.base = stored.doc;
    this.set("dirty");
    return this.flush();
  }

  private async save(doc: ReportDoc, touches: number): Promise<boolean> {
    if (this.status.state === "conflict") return false;
    const text = canonicalJson(doc);
    if (text !== this.saved) {
      this.set("saving");
      this.writing = true;
      try {
        this.seen = await saveDraft(this.ctx, this.id, doc, this.seen);
        this.saved = text;
        const stored = await getReport(this.ctx.db, this.id);
        if (stored?.updated_at === this.seen) this.base = stored.doc;
      } catch (e) {
        if (!(e instanceof ConflictError)) throw e;
        return await this.merge();
      } finally {
        this.writing = false;
      }
    }
    this.set(touches === this.touches ? "saved" : "dirty");
    return true;
  }

  private async merge(): Promise<boolean> {
    const stored = await getReport(this.ctx.db, this.id);
    if (!stored || !this.take(stored)) return false;
    return this.save(this.screen.read(), this.touches);
  }

  private take(stored: Report): boolean {
    const open = stored.status === "draft" && stored.deleted_at === null;
    const added = open ? addedSuggestions(this.base, stored.doc) : null;
    if (!added) {
      this.set("conflict");
      return false;
    }
    this.seen = stored.updated_at;
    this.base = stored.doc;
    if (added.length > 0) this.screen.append(added);
    return true;
  }

  private fail(e: unknown): false {
    this.set("error", e instanceof Error ? e.message : String(e));
    return false;
  }

  private set(state: SaveState, error: string | null = null) {
    this.status = { state, error };
    this.screen.onStatus(this.status);
  }
}
