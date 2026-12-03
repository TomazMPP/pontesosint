/** Migration 0011 on a base written before it: every key of a record. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { dedupeKeys } from "@/domain/normalize";

const DIR = join(import.meta.dirname, "../../src-tauri/migrations");
const FILES = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const MIGRATION = FILES.find((f) => f.startsWith("0011_"))!;

function before0011(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  for (const file of FILES.filter((f) => f < MIGRATION)) db.exec(readFileSync(join(DIR, file), "utf8"));
  return db;
}

interface Row {
  id: string;
  type?: string;
  key: string | null;
  data: Record<string, unknown>;
  created?: string;
  deleted?: boolean;
}

function insert(db: Database.Database, rows: Row[]) {
  const stmt = db.prepare(
    `INSERT INTO entity (id, type, label, dedupe_key, data, created_at, updated_at, deleted_at)
     VALUES (?, ?, 'r', ?, ?, ?, '2026', ?)`,
  );
  for (const r of rows) {
    stmt.run(r.id, r.type ?? "account", r.key, JSON.stringify(r.data), r.created ?? "2026", r.deleted ? "2026" : null);
  }
}

const keys = (db: Database.Database) =>
  db.prepare("SELECT entity_id, key FROM entity_key ORDER BY entity_id, key").all() as { entity_id: string; key: string }[];

describe("migration 0011", () => {
  it("gives each record its key and an account keyed by its id its handle", () => {
    const db = before0011();
    insert(db, [
      { id: "id", key: "account:x#12", data: { platform: " Twitter ", handle: " @@Ana_Dev ", platform_id: "12" } },
      { id: "handle", key: "account:github:octo", data: { platform: "github", handle: "octo" } },
      { id: "mail", type: "email", key: "email:ana@example.com", data: { address: "ana@example.com" } },
      { id: "person", type: "person", key: null, data: {} },
      { id: "gone", key: "account:steam#76561197960287930", data: { platform: "steam", handle: "gabe", platform_id: "76561197960287930" }, deleted: true },
      { id: "accent", key: "account:x#13", data: { platform: "x", handle: "joão", platform_id: "13" } },
      { id: "number", key: "account:x#14", data: { platform: "x", handle: 14, platform_id: "14" } },
      { id: "blank", key: "account:x#15", data: { platform: "x", handle: " @ ", platform_id: "15" } },
    ]);

    db.exec(readFileSync(join(DIR, MIGRATION), "utf8"));

    expect(keys(db)).toEqual([
      { entity_id: "accent", key: "account:x#13" },
      { entity_id: "blank", key: "account:x#15" },
      { entity_id: "gone", key: "account:steam#76561197960287930" },
      { entity_id: "gone", key: "account:steam:gabe" },
      { entity_id: "handle", key: "account:github:octo" },
      { entity_id: "id", key: "account:x#12" },
      { entity_id: "id", key: "account:x:ana_dev" },
      { entity_id: "mail", key: "email:ana@example.com" },
      { entity_id: "number", key: "account:x#14" },
    ]);
  });

  it("writes the handle key as the app does", () => {
    const db = before0011();
    const data = { platform: " Twitter ", handle: " @Ana_Dev ", platform_id: "12" };
    insert(db, [{ id: "a", key: "account:x#12", data }]);
    db.exec(readFileSync(join(DIR, MIGRATION), "utf8"));
    expect(keys(db).map((k) => k.key)).toEqual(dedupeKeys("account", "r", data));
  });

  it("leaves a shared handle with the older record and keeps a key's owner", () => {
    const db = before0011();
    insert(db, [
      { id: "new", key: "account:x#99", data: { platform: "x", handle: "ana", platform_id: "99" }, created: "2026-02" },
      { id: "old", key: "account:x#12", data: { platform: "x", handle: "ana", platform_id: "12" }, created: "2026-01" },
      { id: "plain", key: "account:x:bia", data: { platform: "x", handle: "bia" } },
      { id: "rival", key: "account:x#7", data: { platform: "x", handle: "bia", platform_id: "7" }, created: "2025" },
    ]);
    db.exec(readFileSync(join(DIR, MIGRATION), "utf8"));
    expect(keys(db)).toEqual([
      { entity_id: "new", key: "account:x#99" },
      { entity_id: "old", key: "account:x#12" },
      { entity_id: "old", key: "account:x:ana" },
      { entity_id: "plain", key: "account:x:bia" },
      { entity_id: "rival", key: "account:x#7" },
    ]);
  });

  it("drops the keys of a record erased for good", () => {
    const db = before0011();
    insert(db, [{ id: "a", key: "account:x#12", data: { platform: "x", handle: "ana", platform_id: "12" } }]);
    db.exec(readFileSync(join(DIR, MIGRATION), "utf8"));
    db.exec("DELETE FROM entity WHERE id = 'a'");
    expect(keys(db)).toEqual([]);
  });
});
