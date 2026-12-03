/** Migration 0009 on a base written before it, and the two rules it adds. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";

const DIR = join(import.meta.dirname, "../../src-tauri/migrations");
const FILES = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const MIGRATION = FILES.find((f) => f.startsWith("0009_"))!;

const SESSIONS = `INSERT INTO agent_session (id, title, provider, model, created_at, updated_at)
  VALUES ('s', 'S', 'anthropic', 'm', '2026', '2026'), ('t', 'T', 'anthropic', 'm', '2026', '2026');`;

function before0009(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  for (const file of FILES.filter((f) => f < MIGRATION)) db.exec(readFileSync(join(DIR, file), "utf8"));
  return db;
}

const all = (db: Database.Database, sql: string) => db.prepare(sql).all();

describe("migration 0009", () => {
  it("leaves only the newest open run of a session open", () => {
    const db = before0009();
    db.exec(`${SESSIONS}
      INSERT INTO agent_run (id, session_id, status, started_at) VALUES
        ('r0', 's', 'completed', '2026'), ('r1', 's', 'running', '2026'),
        ('r2', 's', 'waiting_approval', '2026'), ('r3', 's', 'running', '2026'), ('t1', 't', 'running', '2026');
      INSERT INTO agent_tool_call (id, run_id, step, tool, permission, input, status, started_at) VALUES
        ('c1', 'r1', 1, 'fetch_url', 'network', '{}', 'running', '2026'),
        ('c2', 'r2', 1, 'merge', 'destructive', '{}', 'awaiting_approval', '2026'),
        ('c3', 'r3', 1, 'fetch_url', 'network', '{}', 'running', '2026');
      INSERT INTO approval (id, run_id, tool_call_id, kind, title, payload, created_at) VALUES
        ('a2', 'r2', 'c2', 'merge', 'Unir', '{}', '2026'), ('a3', 'r3', NULL, 'merge', 'Unir', '{}', '2026');`);

    db.exec(readFileSync(join(DIR, MIGRATION), "utf8"));

    expect(all(db, "SELECT id, status, error FROM agent_run ORDER BY id")).toEqual([
      { id: "r0", status: "completed", error: null },
      { id: "r1", status: "failed", error: "interrompido" },
      { id: "r2", status: "failed", error: "interrompido" },
      { id: "r3", status: "running", error: null },
      { id: "t1", status: "running", error: null },
    ]);
    expect(all(db, "SELECT id, status FROM agent_tool_call ORDER BY id")).toEqual([
      { id: "c1", status: "error" },
      { id: "c2", status: "denied" },
      { id: "c3", status: "running" },
    ]);
    expect(JSON.parse((db.prepare("SELECT output FROM agent_tool_call WHERE id = 'c2'").get() as { output: string }).output)).toEqual({
      summary: "A execução parou antes desta chamada.",
      text: "A execução parou antes desta chamada.",
    });
    expect(all(db, "SELECT id, status FROM approval ORDER BY id")).toEqual([
      { id: "a2", status: "expired" },
      { id: "a3", status: "pending" },
    ]);
    expect(all(db, "SELECT tbl, row_id FROM audit_log WHERE actor = 'system' ORDER BY tbl, row_id")).toEqual([
      { tbl: "agent_run", row_id: "r1" },
      { tbl: "agent_run", row_id: "r2" },
      { tbl: "approval", row_id: "a2" },
    ]);
  });

  it("changes nothing on a base that already keeps the rule", () => {
    const db = before0009();
    db.exec(`${SESSIONS}
      INSERT INTO agent_run (id, session_id, status, started_at) VALUES
        ('r1', 's', 'failed', '2026'), ('r2', 's', 'waiting_approval', '2026'), ('t1', 't', 'running', '2026');`);
    db.exec(readFileSync(join(DIR, MIGRATION), "utf8"));
    expect(all(db, "SELECT id, status FROM agent_run ORDER BY id")).toEqual([
      { id: "r1", status: "failed" },
      { id: "r2", status: "waiting_approval" },
      { id: "t1", status: "running" },
    ]);
    expect(all(db, "SELECT id FROM audit_log")).toEqual([]);
  });
});

describe("after migration 0009", () => {
  const fresh = () => {
    const { raw } = new MemoryDriver();
    raw.exec(`${SESSIONS} INSERT INTO agent_run (id, session_id, started_at) VALUES ('r1', 's', '2026');`);
    return raw;
  };

  it("holds one open run per session", () => {
    const db = fresh();
    const add = (id: string, session: string, status: string) =>
      db.prepare("INSERT INTO agent_run (id, session_id, status, started_at) VALUES (?, ?, ?, '2026')").run(id, session, status);
    for (const status of ["running", "waiting_approval"]) {
      expect(() => add(`x-${status}`, "s", status)).toThrow("UNIQUE constraint failed: agent_run.session_id");
    }
    add("r0", "s", "completed");
    add("t1", "t", "running");
    expect(() => db.exec("UPDATE agent_run SET status = 'waiting_approval' WHERE id = 'r0'")).toThrow("UNIQUE");
    db.exec("UPDATE agent_run SET status = 'waiting_approval' WHERE id = 'r1'");
    db.exec("UPDATE agent_run SET status = 'cancelled' WHERE id = 'r1'");
    add("r2", "s", "running");
  });

  it("keeps the taint of a run", () => {
    const db = fresh();
    const set = (value: string, or = "") => db.exec(`UPDATE ${or} agent_run SET tainted = ${value} WHERE id = 'r1'`);
    // Values some reader takes for "not tainted"; NULL under OR REPLACE becomes the default 0.
    const odd = ["'x'", "2", "-1"];
    for (const value of odd) expect(() => set(value), value).toThrow("run taint is permanent");
    expect(() => set("NULL", "OR REPLACE")).toThrow("run taint is permanent");
    set("0");
    set("1");
    for (const clear of ["0", "'0'", "0.0", ...odd]) {
      expect(() => set(clear), clear).toThrow("run taint is permanent");
    }
    expect(() => set("NULL", "OR REPLACE")).toThrow("run taint is permanent");
    set("'1'");
    db.exec("UPDATE agent_run SET status = 'completed', tainted = 1 WHERE id = 'r1'");
    expect(db.prepare("SELECT tainted FROM agent_run WHERE id = 'r1'").get()).toEqual({ tainted: 1 });
  });
});
