import { agentEntries, draftKey, type Item, type Model, type Open, sidesOf } from "../../state/index.ts";
import {
  type AgentGroup,
  type AgentsLevel,
  agentsLevel,
  type AgentTab,
  CONTEXT,
  docLevel,
  type DocLevel,
  filesLevel,
  type FilesLevel,
  type HomeRow,
  type InFull,
  LABELS,
  type ListLevel,
  listLevel,
  nothingOpen,
  pageLevel,
  type PageLevel,
  type Row,
  saidOnce,
  searchLevel,
  type SearchLevel,
  type Section,
  type SectionName,
  sectionsOf,
  sessionLevel,
  type SessionLevel,
  threadLevel,
  type ThreadLevel,
  type TriggerCard,
} from "../../view/index.ts";
import type { Field } from "./field.ts";
import type { Paint } from "./paint.ts";
import { NEW_THREAD_KEY, SEARCH_DETAIL, SELF } from "./words.ts";

/** How wide a terminal has to be for two levels side by side, and for three. */
export const TWO = 96;
export const THREE = 128;
/** How wide the agents and rooms are beside the other levels, and the open list. */
export const RAIL = 26;
export const LIST = 34;
/** The most cells a line of a thread takes, so that on a wide terminal it stays short enough to read. */
export const MEASURE = 96;

/** A level: the agents and rooms, the open list, or what is open in it. */
export type Level = "agents" | "list" | "item";

/**
 * How many levels stand side by side at `width`, when the keys are in `front`:
 * one at a time under 96 columns or when the person folds them, two from 96,
 * three from 128. The agents and rooms are never one of two, since nothing is
 * open beside them.
 */
export function levelsAt(width: number, folded: boolean, front: Level): 1 | 2 | 3 {
  if (folded || width < TWO) return 1;
  if (width < THREE) return front === "agents" ? 1 : 2;
  return 3;
}

/** How wide the agents and rooms are at `width`: a column beside the other two levels, or the whole window. */
export const railWidth = (width: number, folded: boolean): number => (levelsAt(width, folded, "agents") === 3 ? RAIL : width);

/** The levels on show at `width`, left to right, when the keys are in `front`. */
export function onShow(width: number, folded: boolean, front: Level): Level[] {
  switch (levelsAt(width, folded, front)) {
    case 1:
      return [front];
    case 2:
      return ["list", "item"];
    case 3:
      return ["agents", "list", "item"];
  }
}

/**
 * The notes the pane of `level` shows: what its level says is not working,
 * but for what a pane to its left already says.
 */
export function notesFor(frame: Frame, level: Level): string[] {
  const { levels, model } = frame;
  const of = (each: Level): string[] => {
    if (each === "agents") return levels.agents.notes;
    if (each === "list") return levels.files?.notes ?? levels.list?.notes ?? [];
    if (model.open.item === undefined) return (levels.doc?.notes ?? levels.page?.notes ?? levels.list?.notes ?? levels.agents.notes);
    return [...(levels.session?.notes ?? []), ...(levels.thread?.notes ?? [])];
  };
  const shown = onShow(frame.width(), frame.folded, frame.front);
  return saidOnce(shown.map(of))[shown.indexOf(level)] ?? [];
}

/** Every level as the views have it now. */
export interface Levels {
  agents: AgentsLevel;
  list: ListLevel | undefined;
  thread: ThreadLevel | undefined;
  /** The session on show: an agent's view of the open thread. */
  session: SessionLevel | undefined;
  /** The page of the agent whose list is open, which stands where a thread would while none is open. */
  page: PageLevel | undefined;
  doc: DocLevel | undefined;
  files: FilesLevel | undefined;
  /** What stands where a thread would be while none is open on another list, or none is open. */
  nothing: string | undefined;
  search: SearchLevel | undefined;
}

export interface LevelsOptions {
  /** The moment it is, in milliseconds since the epoch. */
  now: number;
  /** Whether the console offers `/update`, which puts the gateway's version on this machine. */
  updates: boolean;
  inFull: InFull;
  tab: AgentTab;
  home: Home;
}

export function levelsOf(model: Model, options: LevelsOptions): Levels {
  const at = { now: options.now, self: SELF, updates: options.updates };
  const { home } = options;
  return {
    agents: agentsLevel(model, at),
    list: listLevel(model, { ...at, tab: options.tab }),
    thread: threadLevel(model, { ...at, inFull: options.inFull }),
    session: sessionLevel(model, { ...at, inFull: options.inFull }),
    page: pageLevel(model, at),
    doc: home.file === undefined ? undefined : docLevel(model, home.file.path, { ...at, sort: home.sort, found: home.file.found }),
    files:
      options.tab === "files" ? filesLevel(model, { ...at, query: home.field.text, opened: home.opened }) : undefined,
    nothing: nothingOpen(model, NEW_THREAD_KEY),
    search: searchLevel(model, at),
  };
}

/** The label over the rows of a list as it is drawn: none on an agent's, whose tabs say what it holds, unless pinned threads stand above them. */
export const listLabel = (list: ListLevel): string | undefined => (list.ofAgent && list.pinned.length === 0 ? undefined : LABELS.threads);

/** The row of an agent's name at the top of its list, which opens its page. */
export const pageRow = (list: ListLevel): Row => ({
  id: "page",
  kind: "page",
  label: list.name,
  name: list.name,
  tags: [],
  detail: list.about,
  working: list.working,
  unread: 0,
  yours: false,
  look: list.look,
});

/**
 * The rows of a list in the order they are drawn: on an agent's, its name,
 * which opens its page; then the list's pinned threads, then its other rows,
 * then the row of its archived threads, and theirs while `archived` has them
 * open.
 */
export function listRows(list: ListLevel, archived: boolean): Row[] {
  const away = list.archived === undefined ? [] : [list.archived.row, ...(archived ? list.archived.rows : [])];
  return [...(list.ofAgent ? [pageRow(list)] : []), ...list.pinned, ...list.rows, ...away];
}

export const processTargetKey = (id: string): string => `process:${id}`;
export const triggerTargetKey = (name: string): string => `trigger:${name}`;
export const onceTargetKey = (id: string): string => `once:${id}`;

/** A row on an agent's page that the keys move through, in top-to-bottom order. */
export type PageTarget =
  | { key: string; kind: "process"; agent: string; threadId: string }
  | { key: string; kind: "trigger"; agent: string; target: TriggerCard["target"] }
  | { key: string; kind: "once"; agent: string; threadId: string };

/** Every selectable row on an agent's page: running processes, standing triggers and one-shot triggers. */
export function pageTargets(page: PageLevel | undefined): PageTarget[] {
  if (page === undefined || page.note !== undefined) return [];
  const targets: PageTarget[] = [];
  for (const proc of page.processes) targets.push({ key: processTargetKey(proc.id), kind: "process", agent: proc.agent, threadId: proc.threadId });
  for (const card of page.triggers ?? []) targets.push({ key: triggerTargetKey(card.name), kind: "trigger", agent: card.agent, target: card.target });
  for (const card of page.once) targets.push({ key: onceTargetKey(card.id), kind: "once", agent: card.agent, threadId: card.threadId });
  return targets;
}

/** Whether an agent's page, or a file or folder of its home, is what the thread's pane shows: an agent's list is open with nothing open in it. */
export const pageShown = (model: Pick<Model, "open">): boolean => model.open.list?.kind === "agent" && model.open.item === undefined;

/**
 * What a row is told apart by: an ID is only unique among rows of its kind. A
 * row of the agents and rooms has the key the state gives the place it opens.
 */
export const rowKey = (row: Pick<Row, "kind" | "id">): string => `${row.kind} ${row.id}`;

/** The kind and the ID in a row's key. A kind has no space in it, and a group's ID, which is its name, can have some. */
export function partsOfKey(key: string | undefined): { kind: string; id: string } {
  const [kind = "", ...id] = key?.split(" ") ?? [];
  return { kind, id: id.join(" ") };
}

/** The key of the row of the open list that `item` was opened from, if it has one: a thread not started yet has none. */
export function openedKey(item: Item | undefined): string | undefined {
  return item?.thread === undefined ? undefined : rowKey({ kind: "thread", id: item.thread });
}

/** Where a file is opened: at a heading, or at its start without one; at the words it was found by; or at what the keys had chosen in it. */
export type Seek = { heading: string | undefined } | "found" | "chosen";

export interface OpenFile {
  path: string;
  trail: readonly Omit<OpenFile, "trail">[];
  found: readonly string[];
  line: number | undefined;
  source: boolean;
  folds: ReadonlySet<string>;
  chosen: string | undefined;
  seek: Seek | undefined;
  /** What `seek` went to on the page of `context/`, on which line, and the top of the page then. More of the page can come in above that line, so the page goes to it again until the reader scrolls. */
  held: { seek: Seek; line: number; top: number } | undefined;
}

/** What the open agent's files tab has open, and the file or folder of its home open where a thread would be. */
export interface Home {
  opened: Set<string>;
  field: Field;
  recent: boolean;
  sort: "name" | "changed";
  file: OpenFile | undefined;
}

export const RECENT_SHOWN = 5;

export type FilesRow =
  | { key: string; kind: "page" }
  | { key: string; kind: "recent" }
  | { key: string; kind: "folder"; path: string; open: boolean }
  | { key: string; kind: "file"; path: string; found: string[]; line?: number };

/** The paths of the rows of an agent's files that are marked as open: the file's own, and `context/` for a file on that folder's page. */
export const openPaths = ({ levels, home }: Pick<Frame, "levels" | "home">): string[] =>
  home.file === undefined ? [] : levels.doc?.context === undefined ? [home.file.path] : [home.file.path, CONTEXT];

/** What a row of an agent's home opens, if it opens at all. `context/` opens as a file does, since it is one page and never expands. */
export function openedBy(row: HomeRow): FilesRow | undefined {
  if (row.kind === "folder") return { key: `folder ${row.path}`, kind: "folder", path: row.path, open: row.open };
  if (row.kind !== "file" && row.kind !== "context") return undefined;
  const path = row.kind === "context" ? `${row.path}/` : row.path;
  return { key: `file ${path}`, kind: "file", path, found: [] };
}

export function filesRows(frame: Pick<Frame, "levels" | "home">): FilesRow[] {
  const { files, list } = frame.levels;
  if (files === undefined || list === undefined) return [];
  const rows: FilesRow[] = [{ key: rowKey(pageRow(list)), kind: "page" }];
  if (!files.running) return rows;
  if (files.terms.length > 0) {
    for (const file of files.files) rows.push({ key: `file ${file.path}`, kind: "file", path: file.path, found: files.terms });
    for (const line of files.lines) rows.push({ key: `line ${line.path}:${String(line.line)}`, kind: "file", path: line.path, found: files.terms, line: line.line });
    return rows;
  }
  rows.push({ key: "recent", kind: "recent" });
  if (frame.home.recent)
    for (const file of files.changed.slice(0, RECENT_SHOWN))
      rows.push({
        key: `recent ${file.path}`,
        kind: "file",
        path: file.path,
        found: [],
      });
  return [...rows, ...files.tree.flatMap((row) => openedBy(row) ?? [])];
}

/**
 * What every part of the screen draws from when it is drawn: the paint, the
 * levels, what is open and chosen, and where the keys are. It changes with the
 * state and the keys, and each part reads it as it is drawn.
 */
export interface Frame {
  paint: Paint;
  /** A count that goes up while something moves: the shrimp, the lanterns and the tide. */
  tick: number;
  /** How many rows the levels have: the terminal's, but for the line of keys. */
  height(): number;
  /** How many columns the terminal has. */
  width(): number;
  folded: boolean;
  front: Level;
  model: Model;
  levels: Levels;
  /** The archived threads of the open list are open in place at its foot. */
  archived: boolean;
  /** The tab on show on an agent's list. */
  tab: AgentTab;
  home: Home;
  inFull: InFull;
  /** The row chosen on the agents and rooms, and on the open list, by `rowKey`, and on the agent's page. */
  chosen: { agents: string | undefined; list: string | undefined; page: string | undefined };
  /** The member IDs of the agents that are running. */
  running: ReadonlySet<string>;
  /** The name of this machine, for the line that says who and where the person is. */
  machine: string | undefined;
  shut: Set<SectionName>;
  /** The names of the groups that are open in place under the listed agents. */
  opened: Set<string>;
  recentRoom: number;
  searchAt: number;
}

export const SEARCH_ROW: Row = {
  id: "search",
  kind: "search",
  label: LABELS.search,
  name: LABELS.search,
  tags: [],
  detail: SEARCH_DETAIL,
  working: false,
  unread: 0,
  yours: false,
  look: undefined,
};

export const sectionRow = (section: Section): Row => ({
  id: section.name,
  kind: "section",
  label: section.name,
  name: section.name,
  tags: [],
  detail: "",
  working: section.working,
  unread: section.unread,
  yours: false,
  look: undefined,
});

/** The row of a group under the listed agents, which opens its agents in place and shuts them again. */
const groupRow = (group: AgentGroup): Row => ({
  id: group.name,
  kind: "group",
  label: group.name,
  name: group.name,
  tags: [],
  detail: "",
  working: group.working,
  unread: group.unread,
  yours: false,
  look: undefined,
});

/** The rows of the agents' section: the listed agents, then the row of each group, and under one that is open a row for each of its agents, of a kind of its own, since a listed agent has two. */
export function agentRows(frame: Pick<Frame, "levels" | "opened">): Row[] {
  const { listed, groups } = frame.levels.agents;
  const under = (group: AgentGroup): Row[] => (frame.opened.has(group.name) ? group.rows.map((row): Row => ({ ...row, kind: "in-group" })) : []);
  return [...listed, ...groups.flatMap((group) => [groupRow(group), ...under(group)])];
}

/** The group the agent with member ID `id` is under, or undefined while every agent is listed. */
export const groupWith = ({ levels }: Pick<Frame, "levels">, id: string): AgentGroup | undefined => levels.agents.groups.find((group) => group.rows.some((row) => row.id === id));

/** The key of the place a row of the agents and rooms opens, as the state has it. */
export const opensKey = (row: Pick<Row, "kind" | "id">): string => rowKey(row.kind === "in-group" ? { kind: "agent", id: row.id } : row);

export function railRows(frame: Pick<Frame, "levels" | "shut" | "opened" | "recentRoom">): Row[] {
  const sections = sectionsOf(frame.levels.agents).flatMap((section) => {
    if (section.rows.length === 0) return [];
    const rows = section.name === "agents" ? agentRows(frame) : section.name === "recent" ? section.rows.slice(0, frame.recentRoom) : section.rows;
    if (rows.length === 0) return [];
    return frame.shut.has(section.name) ? [sectionRow(section)] : rows;
  });
  return frame.levels.agents.rows.length === 0 ? sections : [...sections, SEARCH_ROW];
}

export const sectionOf = (kind: string): SectionName | undefined =>
  kind === "agent" || kind === "group" || kind === "in-group" ? "agents" : kind === "room" || kind === "read-only" ? "rooms" : kind === "recent" ? "recent" : undefined;

/** What a search found, in the order it is drawn: the agents, then the messages. */
export const foundRows = (search: SearchLevel): Row[] => [...search.agents, ...search.hits];

/** The member IDs of the agents that are running, as the gateway lists them. */
export const runningIn = (model: Model): Set<string> => new Set(agentEntries(model).filter((entry) => entry.running).map((entry) => entry.id));

/** Whether the open item is a thread the person can write in, and chat is reached: while it is lost, the input goes, and what was typed waits. */
export const writable = (frame: Pick<Frame, "levels" | "model">): boolean =>
  frame.model.open.item !== undefined && frame.levels.thread?.writable === true && frame.model.chat.state !== "down";

/** The views of the open thread that Tab goes through after its conversation, and which of them is on show: 0 for the conversation. */
export function sides(model: Model): { count: number; at: number } {
  const all = sidesOf(model);
  const side = model.open.item?.side;
  return { count: all.length, at: side === undefined ? 0 : all.indexOf(side) + 1 };
}

/** What the keys that depend on where they are do there. The line of keys is made from it. */
export interface Can {
  /** Left and Esc go back a level. */
  back: boolean;
  /** There is an input, and Enter sends what is typed in it. */
  send: boolean;
  /** Up, Down and Right choose and open rows. */
  choose: boolean;
}

/** The level in front, the one the keys are in, as a test that waits for one reads it, with how many levels stand side by side. */
export type Screen = (
  | ({ kind: "agents" } & AgentsLevel)
  | ({ kind: "threads" } & ListLevel)
  | ({ kind: "thread" } & ThreadLevel)
  | ({ kind: "page" } & PageLevel)
  | ({ kind: "doc" } & DocLevel)
  | ({ kind: "files" } & FilesLevel)
  | ({ kind: "search" } & SearchLevel)
) & { levels: 1 | 2 | 3; can: Can };

/** The level in front as a screen: what it shows and what its keys do there. */
export function screenOf(frame: Frame): Screen {
  const { levels, front, model } = frame;
  const count = levelsAt(frame.width(), frame.folded, front);
  const can: Can = { back: front !== "agents", send: false, choose: front !== "item" };
  if (front === "item" && levels.doc !== undefined && pageShown(model))
    return {
      kind: "doc",
      ...levels.doc,
      levels: count,
      can: { ...can, choose: frame.home.file?.chosen !== undefined },
    };
  if (front === "item" && levels.page !== undefined && pageShown(model)) {
    return { kind: "page", ...levels.page, levels: count, can: { ...can, choose: pageTargets(levels.page).length > 0 } };
  }
  if (front === "item" && levels.thread !== undefined) {
    return { kind: "thread", ...levels.thread, levels: count, can: { ...can, send: writable(frame) } };
  }
  if (front === "list" && levels.search !== undefined)
    return {
      kind: "search",
      ...levels.search,
      levels: count,
      can: { ...can, choose: foundRows(levels.search).length > 0 },
    };
  if (front === "list" && levels.files !== undefined) return { kind: "files", ...levels.files, levels: count, can: { ...can, choose: true } };
  if (front === "list" && levels.list !== undefined) {
    return { kind: "threads", ...levels.list, levels: count, can: { ...can, choose: listRows(levels.list, frame.archived).length > 0 } };
  }
  return { kind: "agents", ...levels.agents, levels: count, can: { ...can, back: false, choose: railRows(frame).length > 0 } };
}

/** The open item, as a key for what was typed in it: a thread the person can write in, by its place and ID, or "new" for one not started. */
export function draftKeyOf(open: Open): string | undefined {
  const { item } = open;
  return item !== undefined && item.place.kind !== "read-only" ? draftKey(item) : undefined;
}
