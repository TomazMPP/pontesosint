/** Migration 0010 on a base written before it, and the rules it adds. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";

const DIR = join(import.meta.dirname, "../../src-tauri/migrations");
const FILES = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const MIGRATION = FILES.find((f) => f.startsWith("0010_"))!;

const CASES = `INSERT INTO investigation (id, title, created_at, updated_at)
    VALUES ('i', 'Caso', '2026', '2026'), ('j', 'Outro', '2026', '2026');
  INSERT INTO canvas (id, investigation_id, name, created_at, updated_at)
    VALUES ('c', 'i', 'Mapa', '2026', '2026'), ('cj', 'j', 'Mapa', '2026', '2026');
  INSERT INTO report (id, investigation_id, title, created_at, updated_at)
    VALUES ('p', 'i', 'Perfil', '2026', '2026');`;

function before0010(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  for (const file of FILES.filter((f) => f < MIGRATION)) db.exec(readFileSync(join(DIR, file), "utf8"));
  return db;
}

const all = (db: Database.Database, sql: string) => db.prepare(sql).all();
const session = (id: string, investigation: string | null) =>
  `INSERT INTO agent_session (id, investigation_id, title, provider, model, created_at, updated_at)
   VALUES ('${id}', ${investigation ? `'${investigation}'` : "NULL"}, 'S', 'anthropic', 'm', '2026', '2026');`;

describe("migration 0010", () => {
  it("moves the target of each session out of setting", () => {
    const db = before0010();
    db.exec(`${CASES}
      ${session("both", "i")} ${session("canvas", "i")} ${session("foreign", "i")} ${session("odd", "i")}
      ${session("none", "i")} ${session("global", null)}
      INSERT INTO setting (key, value) VALUES
        ('agent.session.both', '{"canvasId":"c","reportId":"p"}'),
        ('agent.session.canvas', '{"canvasId":"c"}'),
        ('agent.session.foreign', '{"canvasId":"cj","reportId":"gone"}'),
        ('agent.session.odd', '"c"'),
        ('agent.session.global', '{"canvasId":5}'),
        ('agent.session.lost', '{"canvasId":"c"}'),
        ('search.provider', '"brave"');`);

    db.exec(readFileSync(join(DIR, MIGRATION), "utf8"));

    expect(all(db, "SELECT id, canvas_id, report_id FROM agent_session ORDER BY id")).toEqual([
      { id: "both", canvas_id: "c", report_id: "p" },
      { id: "canvas", canvas_id: "c", report_id: null },
      { id: "foreign", canvas_id: null, report_id: null },
      { id: "global", canvas_id: null, report_id: null },
      { id: "none", canvas_id: null, report_id: null },
      { id: "odd", canvas_id: null, report_id: null },
    ]);
    expect(all(db, "SELECT key FROM setting")).toEqual([{ key: "search.provider" }]);
    const audit = all(db, "SELECT action, tbl, row_id, before, after FROM audit_log WHERE actor = 'system' ORDER BY tbl, row_id");
    expect(audit).toEqual([
      {
        action: "update",
        tbl: "agent_session",
        row_id: "both",
        before: '{"canvas_id":null,"report_id":null}',
        after: '{"canvas_id":"c","report_id":"p"}',
      },
      {
        action: "update",
        tbl: "agent_session",
        row_id: "canvas",
        before: '{"canvas_id":null,"report_id":null}',
        after: '{"canvas_id":"c","report_id":null}',
      },
      ...["both", "canvas", "foreign", "global", "lost", "odd"].map((id) => ({
        action: "delete",
        tbl: "setting",
        row_id: `agent.session.${id}`,
        before: expect.any(String),
        after: null,
      })),
    ]);
    const kept = db.prepare("SELECT before FROM audit_log WHERE row_id = 'agent.session.foreign'").get() as { before: string };
    expect(JSON.parse(kept.before)).toEqual({ canvasId: "cj", reportId: "gone" });
  });

  it("changes nothing on a base with no target", () => {
    const db = before0010();
    db.exec(`${CASES} ${session("s", "i")} INSERT INTO setting (key, value) VALUES ('search.provider', '"brave"');`);
    db.exec(readFileSync(join(DIR, MIGRATION), "utf8"));
    expect(all(db, "SELECT id, canvas_id, report_id FROM agent_session")).toEqual([
      { id: "s", canvas_id: null, report_id: null },
    ]);
    expect(all(db, "SELECT key FROM setting")).toEqual([{ key: "search.provider" }]);
    expect(all(db, "SELECT id FROM audit_log")).toEqual([]);
  });
});

describe("after migration 0010", () => {
  const fresh = () => {
    const { raw } = new MemoryDriver();
    raw.exec(`${CASES}
      INSERT INTO agent_session (id, investigation_id, title, provider, model, created_at, updated_at, canvas_id, report_id)
      VALUES ('s', 'i', 'S', 'anthropic', 'm', '2026', '2026', 'c', 'p');
      ${session("t", "i")}`);
    return raw;
  };

  it("keeps the target a session started with", () => {
    const db = fresh();
    for (const change of ["canvas_id = NULL", "canvas_id = 'cj'", "report_id = NULL"]) {
      expect(() => db.exec(`UPDATE agent_session SET ${change} WHERE id = 's'`), change).toThrow(
        "a session target is immutable",
      );
    }
    expect(() => db.exec("UPDATE agent_session SET canvas_id = 'c' WHERE id = 't'")).toThrow("a session target is immutable");
    db.exec("UPDATE agent_session SET title = 'Outra', updated_at = '2027', canvas_id = 'c' WHERE id = 's'");
    db.exec("UPDATE agent_session SET deleted_at = '2027' WHERE id = 's'");
  });

  it("only points at a canvas and a report that exist", () => {
    const db = fresh();
    const add = (canvas: string, report: string) =>
      db.exec(`INSERT INTO agent_session (id, title, provider, model, created_at, updated_at, canvas_id, report_id)
               VALUES ('x', 'S', 'anthropic', 'm', '2026', '2026', ${canvas}, ${report})`);
    expect(() => add("'gone'", "NULL")).toThrow("FOREIGN KEY constraint failed");
    expect(() => add("NULL", "'gone'")).toThrow("FOREIGN KEY constraint failed");
    expect(() => db.exec("DELETE FROM canvas WHERE id = 'c'")).toThrow("FOREIGN KEY constraint failed");
    // A case deleted for good takes its sessions, canvases and reports along.
    db.exec("DELETE FROM investigation WHERE id = 'i'");
    expect(all(db, "SELECT id FROM agent_session")).toEqual([]);
  });

  it("starts a run of a tainted session tainted", () => {
    const db = fresh();
    const add = (id: string, session: string, tainted: string) =>
      db.exec(`INSERT INTO agent_run (id, session_id, status, started_at, tainted)
               VALUES ('${id}', '${session}', 'completed', '2026', ${tainted})`);
    add("r1", "s", "0");
    add("r2", "s", "0");
    db.exec("UPDATE agent_run SET tainted = 1 WHERE id = 'r2'");
    for (const value of ["0", "NULL", "2", "'x'"]) expect(() => add("r3", "s", value), value).toThrow("run taint is inherited");
    add("r3", "s", "1");
    add("r4", "s", "'1'");
    add("t1", "t", "0");
    expect(all(db, "SELECT id, tainted FROM agent_run ORDER BY id")).toEqual([
      { id: "r1", tainted: 0 },
      { id: "r2", tainted: 1 },
      { id: "r3", tainted: 1 },
      { id: "r4", tainted: 1 },
      { id: "t1", tainted: 0 },
    ]);
  });
});
