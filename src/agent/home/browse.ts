import { constants, type Dirent, type Stats } from "node:fs";
import { open, opendir, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  type HomeEntry,
  type HomeFile,
  type HomeFound,
  type HomeIndex,
  type HomePicture,
  MAX_IMAGE_BYTES,
  MAX_PREVIEW_BYTES,
  MAX_TEXT_BYTES,
} from "../../contracts/agent/index.ts";
import { codeOf, compare, textIn, why } from "../../lib/files/index.ts";
import { isAvif, type Picture, pictureOf } from "../../lib/pictures/index.ts";
import { isRefusal, refuse } from "../../lib/refusal/index.ts";
import { matchesTerms, parseSearchTerms, snippetAround } from "../../lib/text/index.ts";
import { isInside } from "./files.ts";
import type { HomePaths } from "./layout.ts";

/** The folder at the top of a home that holds what the agent needs to run, which is never listed or shown. */
const KEPT = "state";

const megabytes = (bytes: number): string => `${String(bytes / 1_000_000)} MB`;

const outside = (path: string): string => `${path} is outside the agent's home.`;
const KEPT_WORDS = "state/ is hidden.";
const missing = (path: string): string => `${path} not found.`;
const unreadable = (path: string, error: unknown): string => `Can't read ${path}: ${why(error)}.`;
const notAFolder = (path: string): string => `${path} is not a folder.`;
const notAFile = (path: string): string => `${path} is not a file.`;
const tooBig = (path: string): string => `${path} is too large to preview (limit ${megabytes(MAX_PREVIEW_BYTES)}).`;
const textTooBig = (path: string): string => `${path} is too large to preview (limit ${megabytes(MAX_TEXT_BYTES)} text).`;
const notShown = (path: string): string => `${path} can't be previewed (not text or PNG/JPEG/GIF/WebP/AVIF).`;
const noThumbnail = (path: string, reason: string): string => `${path} has no thumbnail (${reason}).`;
const noPreview = (path: string, reason: string): string => `Can't resize ${path} (${reason}).`;

const MOST_FILES = 20_000;
const UNWALKED = new Set([".git", "node_modules"]);
const FOUND_LINES = 200;
const FOUND_CHARACTERS = 400;

/** Where the home is, with every link followed, and which paths in it are shown. */
interface Shown {
  /** The home's own path, with every link in it followed. */
  readonly root: string;
  /** Whether a path, with every link in it followed, is in the home and outside `state/`. */
  shows(real: string): boolean;
  /** Whether it is in `state/`. */
  keeps(real: string): boolean;
}

const within = (folder: string, path: string): boolean => path === folder || isInside(folder, path);

async function shownOf(paths: HomePaths): Promise<Shown> {
  const root = await realpath(paths.root);
  const kept = await realpath(paths.state).catch(() => join(root, KEPT));
  const keeps = (real: string): boolean => within(kept, real);
  return { root, keeps, shows: (real) => within(root, real) && !keeps(real) };
}

/** Something in the home that is shown: where it is with every link followed, and what it is. */
interface Found {
  readonly shown: Shown;
  readonly real: string;
  readonly info: Stats;
  /** How the path is written in what the agent says. */
  readonly named: string;
}

/**
 * What `path` names in the home: a path inside it with `/` between folders,
 * `""` for the home itself. It is refused when it leads out of the home, by
 * `..`, from `/` or through a link, when it leads into `state/`, and when there
 * is nothing there.
 */
export async function find(paths: HomePaths, path: string): Promise<Found> {
  if (path.startsWith("/")) refuse(outside(path));
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.includes("..")) refuse(outside(path));
  if (parts[0] === KEPT) refuse(KEPT_WORDS);
  const named = parts.length === 0 ? "The home" : parts.join("/");
  if (path.includes("\0")) refuse(missing(named));
  const shown = await shownOf(paths);
  let real: string;
  let info: Stats;
  try {
    real = await realpath(join(paths.root, ...parts));
    info = await stat(real);
  } catch (error) {
    refuse(codeOf(error) === "ENOENT" ? missing(named) : unreadable(named, error));
  }
  if (shown.keeps(real)) refuse(KEPT_WORDS);
  if (!shown.shows(real)) refuse(outside(named));
  return { shown, real, info, named };
}

/**
 * The entries of the folder at `path` in the home, in order of name, with
 * `state/` left out of the home's own. An entry is a folder or a
 * file when it, or what its link leads to, is one that is shown, and anything
 * else is listed as other and never followed.
 */
export async function folderAt(paths: HomePaths, path: string): Promise<HomeEntry[]> {
  const { shown, real, info, named } = await find(paths, path);
  if (!info.isDirectory()) refuse(notAFolder(named));
  let names: string[];
  try {
    names = await readdir(real);
  } catch (error) {
    refuse(unreadable(named, error));
  }
  const listed = real === shown.root ? names.filter((name) => name !== KEPT) : names;
  const entries = await Promise.all(listed.map((name) => entryOf(shown, join(real, name), name)));
  return entries.sort((a, b) => compare(a.name, b.name));
}

/** An entry of a folder, as `folderAt` lists it: `path` is where it is and `name` what it is called there. */
export async function entryOf(shown: Shown, path: string, name: string): Promise<HomeEntry> {
  try {
    const real = await realpath(path);
    if (shown.shows(real)) {
      const info = await stat(real);
      if (info.isDirectory()) return { name, kind: "folder", size: null, empty: await isEmpty(real) };
      if (info.isFile()) return { name, kind: "file", size: info.size, empty: false };
    }
  } catch {
    // A link to nothing, or an entry that can't be looked at, is something other than a folder or a file to open.
  }
  return { name, kind: "other", size: null, empty: false };
}

/** Whether a folder has no entries, hidden ones included. One that can't be read isn't called empty, so that opening it says why. */
async function isEmpty(folder: string): Promise<boolean> {
  try {
    const entries = await opendir(folder);
    try {
      return (await entries.read()) === null;
    } finally {
      await entries.close();
    }
  } catch {
    return false;
  }
}

/** How much of a file is looked at to tell whether it is text, before it is decoded whole. */
const LOOK_AT = 64 * 1024;

/**
 * Read a file at `path` inside the home: returns PNG/JPEG/GIF/WebP/AVIF images
 * directly up to `MAX_IMAGE_BYTES`, resized via `preview` up to
 * `MAX_PREVIEW_BYTES`, or UTF-8 text (without NUL bytes) up to `MAX_TEXT_BYTES`.
 */
export async function fileAt(
  paths: HomePaths,
  path: string,
  preview: (bytes: Uint8Array, mediaType: Picture["mediaType"]) => Promise<HomePicture | undefined>,
): Promise<HomeFile> {
  const { named, bytes } = await bytesAt(paths, path);
  const mediaType = imageTypeOf(bytes);
  if (mediaType !== undefined) {
    if (bytes.length <= MAX_IMAGE_BYTES) return { kind: "image", mediaType, data: bytes.toString("base64") };
    if (mediaType === "image/avif") refuse(noPreview(named, "AVIF not supported"));
    const smaller = await preview(bytes, mediaType);
    if (smaller !== undefined) {
      const shrunken = pictureOf(Buffer.from(smaller.data, "base64"));
      if (shrunken !== undefined) return { kind: "image", mediaType: shrunken.mediaType, data: smaller.data };
    }
    refuse(noPreview(named, "can't be decoded"));
  }
  const text = textOf(bytes);
  if (text !== undefined) return { kind: "text", text };
  refuse(bytes.length > MAX_TEXT_BYTES && startsAsText(bytes.subarray(0, LOOK_AT)) ? textTooBig(named) : notShown(named));
}

export async function thumbnailAt(
  paths: HomePaths,
  path: string,
  shrink: (bytes: Uint8Array, mediaType: Picture["mediaType"]) => Promise<HomePicture | undefined>,
): Promise<HomePicture> {
  const { named, bytes } = await bytesAt(paths, path);
  const picture = pictureOf(bytes);
  if (picture === undefined) refuse(noThumbnail(named, isAvif(bytes) ? "AVIF not supported" : "not PNG/JPEG/GIF/WebP"));
  return (await shrink(bytes, picture.mediaType)) ?? refuse(noThumbnail(named, "can't be decoded"));
}

export async function filesIn(paths: HomePaths, signal?: AbortSignal): Promise<HomeIndex> {
  const { files, cut } = await listed(paths, signal);
  return { files: files.map(({ path, size, changed }) => ({ path, size, changed })), cut };
}

export async function linesWith(paths: HomePaths, query: string, limit = FOUND_LINES, signal?: AbortSignal): Promise<HomeFound> {
  const terms = parseSearchTerms(query);
  const lines: HomeFound["lines"] = [];
  if (terms.length === 0) return { lines, cut: false };
  const newest = (await listed(paths, signal)).files.filter(({ size }) => size <= MAX_TEXT_BYTES).sort((a, b) => b.changed - a.changed);
  for (const file of newest) {
    signal?.throwIfAborted();
    const text = await textAt(file);
    if (text === undefined || !matchesTerms(text, terms)) continue;
    for (const [index, line] of text.split("\n").entries()) {
      if (!matchesTerms(line, terms)) continue;
      if (lines.length === limit) return { lines, cut: true };
      lines.push({ path: file.path, line: index + 1, text: snippetAround(line, terms, FOUND_CHARACTERS) });
    }
  }
  return { lines, cut: false };
}

interface Listed {
  readonly path: string;
  readonly real: string;
  readonly size: number;
  readonly changed: number;
}

async function listed(paths: HomePaths, signal: AbortSignal | undefined): Promise<{ files: Listed[]; cut: boolean }> {
  const shown = await shownOf(paths);
  const files: Listed[] = [];
  const walk = async (folder: string, under: string): Promise<void> => {
    signal?.throwIfAborted();
    let entries: Dirent[];
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    const looks = await Promise.all(
      entries.sort((a, b) => compare(a.name, b.name)).map(async (entry) => ({ entry, look: await lookAt(shown, join(folder, entry.name), entry) })),
    );
    for (const { entry, look } of looks) {
      if (files.length > MOST_FILES) return;
      if (look === undefined) continue;
      const path = under === "" ? entry.name : `${under}/${entry.name}`;
      if (look.info.isFile()) files.push({ path, real: look.real, size: look.info.size, changed: Math.trunc(look.info.mtimeMs) });
      else if (look.info.isDirectory() && !entry.isSymbolicLink() && !UNWALKED.has(entry.name)) await walk(look.real, path);
    }
  };
  await walk(shown.root, "");
  return { files: files.slice(0, MOST_FILES), cut: files.length > MOST_FILES };
}

async function lookAt(shown: Shown, path: string, entry: Dirent): Promise<{ real: string; info: Stats } | undefined> {
  try {
    const real = entry.isSymbolicLink() ? await realpath(path) : path;
    return shown.shows(real) ? { real, info: await stat(real) } : undefined;
  } catch {
    return undefined;
  }
}

async function textAt(file: Listed): Promise<string | undefined> {
  try {
    return textOf(await bytesOf(file.real, file.path));
  } catch (error) {
    if (isRefusal(error)) return undefined;
    throw error;
  }
}

async function bytesAt(paths: HomePaths, path: string): Promise<{ named: string; bytes: Buffer }> {
  const { real, info, named } = await find(paths, path);
  if (!info.isFile()) refuse(info.isDirectory() ? `${named} is a folder, not a file.` : notAFile(named));
  if (info.size > MAX_PREVIEW_BYTES) refuse(tooBig(named));
  return { named, bytes: await bytesOf(real, named) };
}

async function bytesOf(real: string, named: string): Promise<Buffer> {
  let bytes: Buffer | undefined;
  let problem = notAFile(named);
  try {
    // The path has every link followed already, so a link put in its place since is not followed either.
    const handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const opened = await handle.stat();
      if (opened.isFile() && opened.size > MAX_PREVIEW_BYTES) problem = tooBig(named);
      else if (opened.isFile()) bytes = await handle.readFile();
    } finally {
      await handle.close();
    }
  } catch (error) {
    refuse(unreadable(named, error));
  }
  if (bytes === undefined) refuse(problem);
  if (bytes.length > MAX_PREVIEW_BYTES) refuse(tooBig(named));
  return bytes;
}

const imageTypeOf = (bytes: Buffer): Extract<HomeFile, { kind: "image" }>["mediaType"] | undefined =>
  pictureOf(bytes)?.mediaType ?? (isAvif(bytes) ? "image/avif" : undefined);

function textOf(bytes: Buffer): string | undefined {
  return imageTypeOf(bytes) !== undefined || bytes.length > MAX_TEXT_BYTES ? undefined : textIn(bytes);
}

/** Whether the start of a file reads as UTF-8 text, with no NUL in it. A character cut at the end of it doesn't count. */
function startsAsText(start: Buffer): boolean {
  if (start.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(start, { stream: true });
    return true;
  } catch {
    return false;
  }
}
