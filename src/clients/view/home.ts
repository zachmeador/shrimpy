import { frontmatterBlock, type HomeEntry, type HomeIndex } from "../../contracts/agent/index.ts";
import { oneLine, plain } from "../../lib/plain/index.ts";
import { sizeWords } from "../../lib/text/index.ts";
import { agentEntries, agentNameOf, type Fetched, harnessOf, type Model } from "../state/index.ts";
import { termsOf, typedOf } from "./found.ts";
import type { LevelOptions } from "./level.ts";
import { type Look, lookOf } from "./look.ts";
import { type HomeLinks, markdown, type Md } from "./markdown.ts";
import { notesOf } from "./notes.ts";
import { whenOf } from "./time.ts";
import { EMPTY, findInHome, folderSub, homeNote, nothingInHome, notRunning, SEARCHING } from "./words.ts";

export type HomeOrder = "tree" | "changed";

export interface HomeRow {
  path: string;
  name: string;
  depth: number;
  kind: "folder" | "file" | "other" | "empty" | "note";
  open: boolean;
  when: string | undefined;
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
const NOT_LISTED = new Set(["agent.json", "triggers", "state"]);
const CHANGED_SHOWN = 40;
const FILES_SHOWN = 8;
const LINES_SHOWN = 14;

const leafOf = (path: string): string =>
  path.replace(/\/$/, "").split("/").at(-1) ?? path;
const folderOf = (path: string): string =>
  path.slice(0, path.lastIndexOf("/") + 1);
const listed = (path: string): boolean =>
  !NOT_LISTED.has(path.split("/")[0] ?? "");

interface Indexed {
  files: ReadonlyMap<string, HomeIndex["files"][number]>;
  folders: ReadonlySet<string>;
  named: ReadonlyMap<string, string>;
  whole: boolean;
}

function indexedOf(model: Pick<Model, "home">): Indexed | undefined {
  const read = model.home.index;
  if (read === undefined || "problem" in read) return undefined;
  const files = new Map<string, HomeIndex["files"][number]>();
  const folders = new Set<string>();
  const named = new Map<string, string>();
  const depth = (path: string): number => path.split("/").length;
  const nearer = (a: string, b: string): boolean => (depth(a) - depth(b) || a.localeCompare(b)) < 0;
  for (const file of read.value.files) {
    const { path } = file;
    files.set(path, file);
    for (let at = path.lastIndexOf("/"); at > 0 && !folders.has(path.slice(0, at)); at = path.lastIndexOf("/", at - 1)) folders.add(path.slice(0, at));
    const lower = path.toLowerCase();
    const leaf = lower.slice(lower.lastIndexOf("/") + 1);
    for (const name of [leaf, lower, leaf.replace(/\.md$/, ""), lower.replace(/\.md$/, "")]) {
      const held = named.get(name);
      if (held === undefined || (held !== path && nearer(path, held))) named.set(name, path);
    }
  }
  return { files, folders, named, whole: !read.value.cut };
}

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
      rows.push({
        path,
        name: homeNote(agent, read.problem),
        depth,
        kind: "note",
        open: false,
        when: undefined,
      });
      return;
    }
    const entries =
      path === ""
        ? topOf(read.value)
        : [...read.value].sort(
            (a, b) => Number(b.kind === "folder") - Number(a.kind === "folder"),
          );
    if (entries.length === 0)
      rows.push({
        path,
        name: EMPTY,
        depth,
        kind: "empty",
        open: false,
        when: undefined,
      });
    for (const entry of entries) {
      const full = path === "" ? entry.name : `${path}/${entry.name}`;
      const open = entry.kind === "folder" && opened.has(full);
      const at = entry.kind === "file" ? changed(full) : undefined;
      rows.push({
        path: full,
        name: oneLine(entry.name),
        depth,
        kind: entry.kind,
        open,
        when: at === undefined ? undefined : when(at),
      });
      if (open) walk(full, depth + 1);
    }
  };
  walk("", 0);
  return rows;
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

export function pathFrom(from: string, written: string): string | undefined {
  const parts = written.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of written.split("/")) {
    if (part === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else if (part !== "." && part !== "") parts.push(part);
  }
  const path = parts.join("/");
  const last = written.split("/").at(-1);
  return path !== "" && (last === "" || last === "." || last === "..") ? `${path}/` : path;
}

function leadsTo(index: Indexed | undefined, path: string): { path: string; gone: boolean } {
  if (index === undefined || path === "" || path.endsWith("/") || index.files.has(path)) return { path, gone: false };
  if (index.folders.has(path)) return { path: `${path}/`, gone: false };
  return { path, gone: index.whole };
}

function homeLinks(index: Indexed | undefined, from: string): HomeLinks {
  return {
    here: plain(from),
    known: index?.whole === true,
    path: (written) => {
      const path = pathFrom(from, written);
      if (path === undefined) return undefined;
      const to = leadsTo(index, path);
      return { path: plain(to.path), gone: to.gone };
    },
    named: (name) => {
      const path = index?.named.get(name.toLowerCase());
      return path === undefined ? undefined : plain(path);
    },
  };
}

/** Resolve wiki-links in messages from `agent` against its home index, or undefined for external-harness agents. */
export const messageLinks = (model: Pick<Model, "home" | "open" | "agents">, agent: string): HomeLinks | undefined =>
  harnessOf(model, agent) !== null
    ? undefined
    : homeLinks(model.open.list?.kind === "agent" && model.open.list.id === agent ? indexedOf(model) : undefined, "");

export interface FolderRow {
  path: string;
  name: string;
  folder: boolean;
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

export interface DocLevel {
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

const README = /^(readme|index)\.md$/i;

export function docLevel(
  model: Model,
  path: string,
  options: DocOptions,
): DocLevel | undefined {
  const { list } = model.open;
  if (list?.kind !== "agent") return undefined;
  const agent = list.id;
  const name = agentNameOf(model, agent);
  const running =
    agentEntries(model).find((each) => each.id === agent)?.running === true;
  const folder = path.endsWith("/") || path === "";
  const bare = path.replace(/\/$/, "");
  const parts = bare.split("/").filter((part) => part !== "");
  const crumbs = parts
    .slice(0, -1)
    .map((part, at) => ({
      name: oneLine(part),
      path: `${parts.slice(0, at + 1).join("/")}/`,
    }));
  const index = indexedOf(model);
  const changedOf = (at: string): number | undefined => index?.files.get(at)?.changed;
  const base = {
    agent,
    name: oneLine(name),
    look: lookOf(model, agent),
    running,
    path: oneLine(path),
    folder,
    crumbs,
    leaf: oneLine(leafOf(bare)),
    notes: notesOf(
      model,
      {
        agent,
        watching: true,
        looking: undefined,
        refused: undefined,
        notice: true,
      },
      options.self,
    ),
  };
  if (folder) {
    const read = model.home.folders[bare];
    const entries = read !== undefined && "value" in read ? read.value : [];
    const rows: FolderRow[] = entries
      .filter((entry) => entry.kind !== "other" && (bare !== "" || !NOT_LISTED.has(entry.name)))
      .map((entry) => {
        const at = bare === "" ? entry.name : `${bare}/${entry.name}`;
        const changed = changedOf(at);
        return {
          path: entry.kind === "folder" ? `${at}/` : at,
          name: oneLine(entry.name),
          folder: entry.kind === "folder",
          size: entry.size === null ? undefined : sizeWords(entry.size),
          when:
            changed === undefined ? undefined : whenOf(changed, options.now),
          changed: changed ?? 0,
        };
      })
      .sort(
        (a, b) =>
          Number(b.folder) - Number(a.folder) ||
          (options.sort === "changed"
            ? b.changed - a.changed
            : a.name.localeCompare(b.name)),
      )
      .map(({ changed: _changed, ...row }) => row);
    const readmeEntry = entries.find(
      (entry) => entry.kind === "file" && README.test(entry.name),
    );
    const readmePath =
      readmeEntry === undefined
        ? undefined
        : bare === ""
          ? readmeEntry.name
          : `${bare}/${readmeEntry.name}`;
    const readmeFile =
      readmePath === undefined ? undefined : model.home.files[readmePath];
    const readme =
      readmePath !== undefined &&
      readmeFile !== undefined &&
      "value" in readmeFile &&
      readmeFile.value.kind === "text"
        ? {
            path: readmePath,
            doc: noteOf(index, readmePath, readmeFile.value.text, options.found)
              .doc,
          }
        : undefined;
    const folders = rows.filter((row) => row.folder).length;
    const pictures = readme === undefined ? [] : picturesIn(readme.doc);
    return {
      ...base,
      needs: needsOf(model, readmePath === undefined ? [] : [readmePath], pictures),
      sub: folderSub(folders, rows.length - folders),
      shown:
        read !== undefined && "problem" in read
          ? { kind: "note", note: homeNote(name, read.problem) }
          : undefined,
      readme,
      rows,
      from: undefined,
      pictures,
    };
  }
  const file = model.home.files[bare];
  const entry = index?.files.get(bare);
  const changed = entry?.changed;
  const sub = [
    entry === undefined ? undefined : sizeWords(entry.size),
    changed === undefined
      ? undefined
      : `changed ${whenOf(changed, options.now)}`,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
  let shown: Shown | undefined;
  if (file !== undefined && "problem" in file)
    shown = { kind: "note", note: homeNote(name, file.problem) };
  else if (file?.value.kind === "image")
    shown = {
      kind: "picture",
      mediaType: file.value.mediaType,
      data: file.value.data,
    };
  else if (file !== undefined) {
    const text = file.value.text;
    if (text === "") shown = { kind: "empty" };
    else if (bare.toLowerCase().endsWith(".svg")) shown = { kind: "svg", svg: text, source: plain(text) };
    else if (bare.toLowerCase().endsWith(".md"))
      shown = {
        kind: "markdown",
        ...noteOf(index, bare, text, options.found),
        source: plain(text),
      };
    else shown = { kind: "text", text: plain(text) };
  }
  const pictures = shown?.kind === "markdown" ? picturesIn(shown.doc) : [];
  return {
    ...base,
    needs: needsOf(model, [], pictures),
    sub,
    shown,
    readme: undefined,
    rows: [],
    from: linkedFrom(model, index, bare),
    pictures,
  };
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

function noteOf(
  index: Indexed | undefined,
  path: string,
  text: string,
  found: readonly string[],
): { front: string | undefined; doc: Md[] } {
  const block = frontmatterBlock(text);
  const body = block === undefined ? text : block.body;
  return {
    front:
      block === undefined
        ? undefined
        : plain(["---", ...block.lines, "---"].join("\n")),
    doc: markdown(body, { home: homeLinks(index, path), found }),
  };
}

function picturesIn(doc: readonly Md[]): string[] {
  const out: string[] = [];
  const walk = (nodes: readonly Md[]): void => {
    for (const node of nodes) {
      if (typeof node === "string") continue;
      if (
        node.tag === "picture" &&
        node.path !== undefined &&
        !out.includes(node.path)
      )
        out.push(node.path);
      walk(node.children);
    }
  };
  walk(doc);
  return out;
}

function linkedFrom(model: Model, index: Indexed | undefined, path: string): string[] | undefined {
  const read = model.home.links[path];
  if (read === undefined) return undefined;
  if ("problem" in read) return [];
  const leadsHere = (nodes: readonly Md[]): boolean =>
    nodes.some((node) => typeof node !== "string" && (node.path === path || node.link?.path === path || leadsHere(node.children)));
  const from = new Set<string>();
  for (const line of read.value.lines) {
    if (line.path === path || !line.path.toLowerCase().endsWith(".md"))
      continue;
    if (leadsHere(markdown(line.text, { home: homeLinks(index, line.path) }))) from.add(line.path);
  }
  return [...from]
    .sort((a, b) => a.localeCompare(b))
    .map((each) => oneLine(each));
}

export const linkName = (path: string): string =>
  leafOf(path).replace(/\.md$/i, "");
