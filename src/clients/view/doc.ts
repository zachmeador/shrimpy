import { oneLine, plain } from "../../lib/plain/index.ts";
import { sizeWords } from "../../lib/text/index.ts";
import { agentEntries, agentNameOf, type Fetched, type Model } from "../state/index.ts";
import { CONTEXT, type Indexed, indexedOf, leafOf, linkedFrom, noteOf, NOT_LISTED, picturesIn } from "./home-links.ts";
import type { LevelOptions } from "./level.ts";
import { type Look, lookOf } from "./look.ts";
import type { Md } from "./markdown.ts";
import { notesOf } from "./notes.ts";
import { whenOf } from "./time.ts";
import { contextSub, folderSub, homeNote } from "./words.ts";

export interface FolderRow {
  path: string;
  name: string;
  folder: boolean;
  /** A folder with nothing in it, which doesn't open. */
  empty: boolean;
  size: string | undefined;
  when: string | undefined;
}

export type Shown =
  | { kind: "markdown"; front: string | undefined; doc: Md[]; source: string }
  | { kind: "text"; text: string }
  | { kind: "picture"; mediaType: string; data: string }
  | { kind: "svg"; svg: string; source: string }
  | { kind: "note"; note: string }
  | { kind: "empty" };

/** A file the agent reads from `context/`, as that folder's page shows it. */
export interface ContextFile {
  path: string;
  /** Its size and when it changed. */
  sub: string;
  shown: Shown | undefined;
  from: string[] | undefined;
}

/** What the agent skips in `context/`, and why. */
export interface SkippedRow {
  path: string;
  name: string;
  reason: string;
  /** Whether it opens. A broken symlink doesn't, and neither does a link out of the home. */
  opens: boolean;
}

/** `context/` as one page: every file the agent reads from it, in the agent's order, then what the agent skips. */
export interface ContextPage {
  files: ContextFile[];
  skipped: SkippedRow[];
  /** The file the page was opened at. */
  at: string | undefined;
}

export interface DocLevel {
  /** The files the page is made of, each read again when the page opens, with the notes that link to it. */
  reads: string[];
  /** What the page shows of other files, and doesn't have yet. */
  needs: { files: string[]; thumbnails: string[] };
  agent: string;
  name: string;
  look: Look;
  running: boolean;
  path: string;
  folder: boolean;
  crumbs: { name: string; path: string }[];
  leaf: string;
  sub: string;
  shown: Shown | undefined;
  /** The page of `context/`, which stands in place of a list of what is in the folder. */
  context: ContextPage | undefined;
  readme: { path: string; doc: Md[] } | undefined;
  rows: FolderRow[];
  from: string[] | undefined;
  pictures: string[];
  notes: string[];
}

export interface DocOptions extends LevelOptions {
  sort: "name" | "changed";
  found: readonly string[];
}

/** What a page is made of, apart from where in the home it is. */
type Page = Pick<DocLevel, "reads" | "needs" | "sub" | "shown" | "context" | "readme" | "rows" | "from" | "pictures">;

/** What every page is made from: the model, the agent's name, the home's index, and how the page is shown. */
interface Making {
  model: Model;
  name: string;
  index: Indexed | undefined;
  options: DocOptions;
}

const README = /^(readme|index)\.md$/i;

/** Whether `path` opens the page of `context/`: it is the folder itself, or a file the agent reads from it. */
function onContextPage({ home: { context } }: Model, path: string): boolean {
  return path === CONTEXT || (path.startsWith(CONTEXT) && context !== undefined && "value" in context && context.value.files.includes(path));
}

/** The page of a file or folder of the open agent's home. A file the agent reads from `context/` opens the page of that folder. */
export function docLevel(model: Model, path: string, options: DocOptions): DocLevel | undefined {
  const { list } = model.open;
  if (list?.kind !== "agent") return undefined;
  const agent = list.id;
  const name = agentNameOf(model, agent);
  const making = { model, name, index: indexedOf(model), options };
  const inContext = onContextPage(model, path);
  const shown = inContext ? CONTEXT : path;
  const folder = shown.endsWith("/") || shown === "";
  const bare = shown.replace(/\/$/, "");
  const parts = bare.split("/").filter((part) => part !== "");
  return {
    ...(inContext ? contextPage(making, path) : folder ? folderPage(making, bare) : filePage(making, bare)),
    agent,
    name: oneLine(name),
    look: lookOf(model, agent),
    running: agentEntries(model).find((each) => each.id === agent)?.running === true,
    path: oneLine(shown),
    folder,
    crumbs: parts.slice(0, -1).map((part, at) => ({ name: oneLine(part), path: `${parts.slice(0, at + 1).join("/")}/` })),
    leaf: oneLine(leafOf(bare)),
    notes: notesOf(model, { agent, watching: true, looking: undefined, refused: undefined, notice: true }, options.self),
  };
}

function folderPage({ model, name, index, options }: Making, path: string): Page {
  const read = model.home.folders[path];
  const entries = read !== undefined && "value" in read ? read.value : [];
  const pathOf = (entry: string): string => (path === "" ? entry : `${path}/${entry}`);
  const rows = entries
    .filter((entry) => entry.kind !== "other" && (path !== "" || !NOT_LISTED.has(entry.name)))
    .map((entry) => {
      const at = pathOf(entry.name);
      const changed = index?.files.get(at)?.changed;
      const folder = entry.kind === "folder";
      const row: FolderRow = {
        path: folder ? `${at}/` : at,
        name: oneLine(entry.name),
        folder,
        empty: entry.empty,
        size: entry.size === null ? undefined : sizeWords(entry.size),
        when: changed === undefined ? undefined : whenOf(changed, options.now),
      };
      return { row, changed: changed ?? 0 };
    })
    .sort((a, b) => Number(b.row.folder) - Number(a.row.folder) || (options.sort === "changed" ? b.changed - a.changed : a.row.name.localeCompare(b.row.name)))
    .map(({ row }) => row);
  const readmeName = entries.find((entry) => entry.kind === "file" && README.test(entry.name))?.name;
  const readmePath = readmeName === undefined ? undefined : pathOf(readmeName);
  const readmeRead = readmePath === undefined ? undefined : model.home.files[readmePath];
  const readme =
    readmePath !== undefined && readmeRead !== undefined && "value" in readmeRead && readmeRead.value.kind === "text"
      ? { path: readmePath, doc: noteOf(index, readmePath, readmeRead.value.text, options.found).doc }
      : undefined;
  const folders = rows.filter((row) => row.folder).length;
  const pictures = readme === undefined ? [] : picturesIn(readme.doc);
  return {
    reads: [],
    needs: needsOf(model, readmePath === undefined ? [] : [readmePath], pictures),
    sub: folderSub(folders, rows.length - folders),
    shown: read !== undefined && "problem" in read ? { kind: "note", note: homeNote(name, read.problem) } : undefined,
    context: undefined,
    readme,
    rows,
    from: undefined,
    pictures,
  };
}

function filePage(making: Making, path: string): Page {
  const { model, index, options } = making;
  const entry = index?.files.get(path);
  // Until it is known which files the agent reads from `context/`, a file there may open that folder's page instead.
  const unsure = path.startsWith(CONTEXT) && model.home.context === undefined;
  const shown = unsure ? undefined : shownOf(making, path, options.found);
  const pictures = shown?.kind === "markdown" ? picturesIn(shown.doc) : [];
  return {
    reads: [path],
    needs: needsOf(model, [], pictures),
    sub: entry === undefined ? "" : `${sizeWords(entry.size)} · changed ${whenOf(entry.changed, options.now)}`,
    shown,
    context: undefined,
    readme: undefined,
    rows: [],
    from: linkedFrom(model, index, path),
    pictures,
  };
}

/** The page of `context/`, opened at `path`: the folder itself, or a file in it. */
function contextPage(making: Making, path: string): Page {
  const { model, name, index, options } = making;
  const read = model.home.context;
  const { files, skipped } = read !== undefined && "value" in read ? read.value : { files: [], skipped: [] };
  const at = path === CONTEXT ? undefined : path;
  const shown = files.map((file): ContextFile => {
    const entry = index?.files.get(file);
    return {
      path: oneLine(file),
      sub: entry === undefined ? "" : `${sizeWords(entry.size)} · ${whenOf(entry.changed, options.now)}`,
      shown: shownOf(making, file, file === at ? options.found : []),
      from: linkedFrom(model, index, file),
    };
  });
  const sizes = files.map((file) => index?.files.get(file)?.size);
  const size = sizes.reduce((sum, each) => (sum === undefined || each === undefined ? undefined : sum + each), 0);
  const pictures = [...new Set(shown.flatMap((file) => (file.shown?.kind === "markdown" ? picturesIn(file.shown.doc) : [])))];
  return {
    reads: files,
    needs: needsOf(model, [], pictures),
    sub: read === undefined || "problem" in read ? "" : contextSub(files.length, size === undefined ? undefined : sizeWords(size), skipped.length),
    shown:
      read === undefined
        ? undefined
        : "problem" in read
          ? { kind: "note", note: homeNote(name, read.problem) }
          : files.length + skipped.length === 0
            ? { kind: "empty" }
            : undefined,
    context: {
      files: shown,
      skipped: skipped.map((each) => {
        const folder = each.kind === "folder" ? "/" : "";
        return { path: `${each.path}${folder}`, name: `${oneLine(each.path)}${folder}`, reason: oneLine(each.reason), opens: each.kind !== "other" };
      }),
      at,
    },
    readme: undefined,
    rows: [],
    from: undefined,
    pictures,
  };
}

/** A file as a page shows it, once it has been read. */
function shownOf({ model, name, index }: Making, path: string, found: readonly string[]): Shown | undefined {
  const file = model.home.files[path];
  if (file === undefined) return undefined;
  if ("problem" in file) return { kind: "note", note: homeNote(name, file.problem) };
  if (file.value.kind === "image") return { kind: "picture", mediaType: file.value.mediaType, data: file.value.data };
  const { text } = file.value;
  if (text === "") return { kind: "empty" };
  const lower = path.toLowerCase();
  if (lower.endsWith(".svg")) return { kind: "svg", svg: text, source: plain(text) };
  if (lower.endsWith(".md")) return { kind: "markdown", ...noteOf(index, path, text, found), source: plain(text) };
  return { kind: "text", text: plain(text) };
}

const WHOLE = /\.(svg|avif)$/i;

function needsOf(
  model: Model,
  files: string[],
  pictures: readonly string[],
): DocLevel["needs"] {
  const { home } = model;
  const needed = (read: Fetched<unknown> | undefined): boolean => read === undefined || "problem" in read;
  return {
    files: [...files, ...pictures.filter((path) => WHOLE.test(path))].filter((path) => needed(home.files[path])),
    thumbnails: pictures.filter((path) => !WHOLE.test(path) && needed(home.thumbnails[path])),
  };
}
