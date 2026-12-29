import { frontmatterBlock, type HomeIndex } from "../../contracts/agent/index.ts";
import { oneLine, plain } from "../../lib/plain/index.ts";
import { harnessOf, type Model } from "../state/index.ts";
import { type HomeLinks, markdown, type Md } from "./markdown.ts";

/** The parts of a home that the files tab leaves out: `agent.json` and `triggers/` are on the agent's page, and `state/` is the program's. */
export const NOT_LISTED = new Set(["agent.json", "triggers", "state"]);

/** The folder whose Markdown files are always in the agent's instructions. It opens as one page, in place of a list of its files. */
export const CONTEXT = "context/";

export const leafOf = (path: string): string =>
  path.replace(/\/$/, "").split("/").at(-1) ?? path;

/** What the home's index says of its files, to find where a link in a note leads. */
export interface Indexed {
  files: ReadonlyMap<string, HomeIndex["files"][number]>;
  folders: ReadonlySet<string>;
  named: ReadonlyMap<string, string>;
  whole: boolean;
}

export function indexedOf(model: Pick<Model, "home">): Indexed | undefined {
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

function pathFrom(from: string, written: string): string | undefined {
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

export function noteOf(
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

export function picturesIn(doc: readonly Md[]): string[] {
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

export function linkedFrom(model: Model, index: Indexed | undefined, path: string): string[] | undefined {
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

