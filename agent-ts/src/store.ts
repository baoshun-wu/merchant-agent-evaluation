import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config, defaults, settingsSchema } from "./config";
mkdirSync(dirname(config.db), { recursive: true });
const db = new DatabaseSync(config.db);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;
CREATE TABLE IF NOT EXISTS objects (kind TEXT, id TEXT, updated INTEGER, body TEXT, PRIMARY KEY(kind,id));
CREATE INDEX IF NOT EXISTS recent ON objects(kind,updated DESC)`);
export function put(kind: string, id: string, data: unknown) {
  db.prepare("INSERT OR REPLACE INTO objects VALUES(?,?,?,?)").run(
    kind,
    id,
    Date.now(),
    JSON.stringify(data),
  );
}
export function get<T>(kind: string, id: string): T | undefined {
  const row = db.prepare("SELECT body FROM objects WHERE kind=? AND id=?").get(kind, id);
  return row ? JSON.parse(String(row.body)) : undefined;
}
export function list<T>(kind: string, n = 200): T[] {
  return db
    .prepare("SELECT body FROM objects WHERE kind=? ORDER BY updated DESC,rowid DESC LIMIT ?")
    .all(kind, n)
    .map((row) => JSON.parse(String(row.body)));
}
export function drop(kind: string, id: string) {
  db.prepare("DELETE FROM objects WHERE kind=? AND id=?").run(kind, id);
}
export function prune(kind: string, limit: number) {
  db.prepare(
    "DELETE FROM objects WHERE kind=? AND rowid IN (SELECT rowid FROM objects WHERE kind=? ORDER BY updated DESC,rowid DESC LIMIT -1 OFFSET ?)",
  ).run(kind, kind, limit);
}
export function settings() {
  return settingsSchema.parse(get("config", "current") ?? defaults);
}
export function redact(text: string) {
  return text
    .replace(/(?:sk-|Bearer\s+)[\w.-]+/gi, "[凭据]")
    .replace(/[\w.+-]+@[\w.-]+/g, "[邮箱]")
    .replace(/\d{7,}/g, "[号码]");
}
