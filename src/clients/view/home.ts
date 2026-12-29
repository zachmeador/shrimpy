import type { HomeEntry } from "../../contracts/agent/index.ts";
import { oneLine, plain } from "../../lib/plain/index.ts";
import { agentEntries, agentNameOf, type Model } from "../state/index.ts";
import { termsOf, typedOf } from "./found.ts";
import { CONTEXT, leafOf, NOT_LISTED } from "./home-links.ts";
import type { LevelOptions } from "./level.ts";
import { notesOf } from "./notes.ts";
import { whenOf } from "./time.ts";
import { EMPTY, EMPTY_FOLDER, fileCount, findInHome, homeNote, nothingInHome, notRunning, SEARCHING } from "./words.ts";

export type HomeOrder = "tree" | "changed";

export interface HomeRow {
  path: string;
  name: string;
  depth: number;
  /**
   * A folder that opens in place, `context/`, which only opens as a page, a
   * folder with nothing in it, a file, or something else; or, in place of rows,
   * why a folder couldn't be read, or that the home has nothing to list.
   */
  kind: "folder" | "context" | "empty" | "file" | "other" | "note" | "none";
  open: boolean;
  /** What the row says at its end: when a file changed, how many files of `context/` the agent reads, or that a folder is empty. */
  end: string | undefined;
}

export interface FoundFile {
  path: string;
  name: string;
  folder: string;
  when: string;
}

export interface FoundLine {
  path: string;
  line: number;
  text: string;
}

export interface FilesLevel {
  agent: string;
  name: string;
  running: boolean;
  field: string;
  query: string;
  terms: string[];
  tree: HomeRow[];
  changed: FoundFile[];
  files: FoundFile[];
  lines: FoundLine[];
  said: string | undefined;
  notes: string[];
}

export interface FilesOptions extends LevelOptions { query: string; opened: ReadonlySet<string> }

const PARTS = ["SOUL.md", "context", "skills", "vault", "breadcrumbs"];
const CHANGED_SHOWN = 40;
const FILES_SHOWN = 8;
const LINES_SHOWN = 14;

const folderOf = (path: string): string =>
  path.slice(0, path.lastIndexOf("/") + 1);
const listed = (path: string): boolean =>
  !NOT_LISTED.has(path.split("/")[0] ?? "");

export function filesLevel(model: Model, options: FilesOptions): FilesLevel | undefined {
  const { list } = model.open;
  if (list?.kind !== "agent") return undefined;
  const agent = list.id;
  const name = agentNameOf(model, agent);
  const running = agentEntries(model).find((each) => each.id === agent)?.running === true;
  const terms = termsOf(options.query);
  const all = model.home.index !== undefined && "value" in model.home.index ? model.home.index.value.files : [];
  const index = all.filter((file) => listed(file.path));
  const changedAt = new Map(all.map((file) => [file.path, file.changed]));
  const when = (changed: number): string => whenOf(changed, options.now);
  const foundFile = (file: { path: string; changed: number }): FoundFile => ({
    path: file.path,
    name: oneLine(leafOf(file.path)),
    folder: oneLine(folderOf(file.path)),
    when: when(file.changed),
  });
  const has = (text: string): boolean =>
    terms.every((term) => text.toLowerCase().includes(term));

  const found = model.home.found;
  const read = found?.query === options.query ? found.read : undefined;
  const lines =
    terms.length === 0 || read === undefined || "problem" in read
      ? []
      : read.value.lines
          .filter((line) => listed(line.path))
          .slice(0, LINES_SHOWN)
          .map((line) => ({
            ...line,
            path: oneLine(line.path),
            text: wordsOf(line.text),
          }));
  const files =
    terms.length === 0
      ? []
      : index
          .filter((file) => has(file.path))
          .sort((a, b) => Number(has(leafOf(b.path))) - Number(has(leafOf(a.path))) || a.path.localeCompare(b.path))
          .slice(0, FILES_SHOWN)
          .map(foundFile);
  let said: string | undefined;
  if (!running) said = notRunning(name);
  else if (terms.length > 0 && read === undefined) said = files.length > 0 ? undefined : SEARCHING;
  else if (terms.length > 0 && read !== undefined && "problem" in read) said = homeNote(name, read.problem);
  else if (terms.length > 0 && files.length === 0 && lines.length === 0) said = nothingInHome(name, options.query);

  return {
    agent,
    name: oneLine(name),
    running,
    field: findInHome(name),
    query: typedOf(options.query),
    terms,
    tree: running && terms.length === 0 ? tree(model, name, options.opened, (path) => changedAt.get(path), when) : [],
    changed:
      running && terms.length === 0
        ? [...index].sort((a, b) => b.changed - a.changed || a.path.localeCompare(b.path)).slice(0, CHANGED_SHOWN).map(foundFile)
        : [],
    files,
    lines,
    said,
    notes: notesOf(model, { agent, watching: true, looking: undefined, refused: undefined, notice: false }, options.self),
  };
}

const wordsOf = (line: string): string =>
  oneLine(plain(line))
    .replace(/\[?!\[[^\]]*\]\([^)]*\)(?:\]\([^)]*\))?|!\[\[[^\]]*\]\]/g, "")
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g,
      (_, name: string, words: string | undefined) => words ?? name,
    )
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/^[#>\-\s|]+/, "")
    .replace(/[*`]/g, "")
    .trim();

function tree(
  model: Model,
  agent: string,
  opened: ReadonlySet<string>,
  changed: (path: string) => number | undefined,
  when: (changed: number) => string,
): HomeRow[] {
  const rows: HomeRow[] = [];
  const walk = (path: string, depth: number): void => {
    const read = model.home.folders[path];
    if (read === undefined) return;
    if ("problem" in read) {
      rows.push({ path, name: homeNote(agent, read.problem), depth, kind: "note", open: false, end: undefined });
      return;
    }
    const entries = path === "" ? topOf(read.value) : [...read.value].sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder"));
    if (entries.length === 0) rows.push({ path, name: EMPTY, depth, kind: "none", open: false, end: undefined });
    for (const entry of entries) {
      const full = path === "" ? entry.name : `${path}/${entry.name}`;
      const row = { path: full, name: oneLine(entry.name), depth, open: false };
      const inside = opened.has(full) ? model.home.folders[full] : undefined;
      // An open folder that turns out to have nothing in it is shown as empty too.
      if (entry.empty || (inside !== undefined && "value" in inside && inside.value.length === 0)) rows.push({ ...row, kind: "empty", end: EMPTY_FOLDER });
      else if (entry.kind === "folder" && `${full}/` === CONTEXT) rows.push({ ...row, ...contextRow(model) });
      else if (entry.kind === "folder") {
        const open = opened.has(full);
        rows.push({ ...row, kind: "folder", open, end: undefined });
        if (open) walk(full, depth + 1);
      } else {
        const at = entry.kind === "file" ? changed(full) : undefined;
        rows.push({ ...row, kind: entry.kind, end: at === undefined ? undefined : when(at) });
      }
    }
  };
  walk("", 0);
  return rows;
}

/** What is different about the row of `context/`: it says how many files the agent reads from the folder, once that is known. */
function contextRow({ home }: Model): Pick<HomeRow, "kind" | "end"> {
  if (home.context === undefined || "problem" in home.context) return { kind: "context", end: undefined };
  const { files, skipped } = home.context.value;
  return files.length + skipped.length === 0 ? { kind: "empty", end: EMPTY_FOLDER } : { kind: "context", end: fileCount(files.length) };
}

function topOf(entries: readonly HomeEntry[]): HomeEntry[] {
  const parts = PARTS.flatMap((name) =>
    entries.filter((entry) => entry.name === name),
  );
  const rest = entries.filter(
    (entry) => !PARTS.includes(entry.name) && !NOT_LISTED.has(entry.name),
  );
  return [
    ...parts,
    ...rest.sort(
      (a, b) => Number(b.kind === "folder") - Number(a.kind === "folder"),
    ),
  ];
}
