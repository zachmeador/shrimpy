import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { homePaths } from "../home/index.ts";

/**
 * Give `home` the storage an agent of 3.1.0 left: one that 3.1.0 made, one that
 * 3.0.0 made and 3.1.0 then started on and stopped, or one that 3.0.0 left with
 * a turn running and a message waiting behind it, which 3.1.0 converted and was
 * killed before it ran either.
 */
export function writeStorageOf(home: string, left: "3.1.0" | "3.1.0-from-3.0.0" | "3.1.0-from-3.0.0-waiting"): string {
  const { database } = homePaths(home);
  mkdirSync(dirname(database), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(database);
  db.exec(readFileSync(new URL(`storage-${left}.sql`, import.meta.url), "utf8"));
  db.close();
  return database;
}
