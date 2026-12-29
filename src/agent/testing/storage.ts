import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { homePaths } from "../home/index.ts";

export function writeStorageOf(home: string, release: "3.0.0" | "3.1.0"): string {
  const { database } = homePaths(home);
  mkdirSync(dirname(database), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(database);
  db.exec(readFileSync(new URL(`storage-${release}.sql`, import.meta.url), "utf8"));
  db.close();
  return database;
}
