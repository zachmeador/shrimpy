import { dots } from "../../look/index.ts";
import {
  agentsTally,
  type AgentTab,
  EMPTY,
  type FilesLevel,
  foundFiles,
  foundLines,
  type Hit,
  LABELS,
  type SearchLevel,
  thenStart,
  type Row,
} from "../../view/index.ts";
import { fieldLine } from "./field.ts";
import { role, type Run, runsWidth } from "./paint.ts";
import { foundRuns, hint, isChosen, label, lamp, type Line, marking, noteRuns, placeLines, rowEnd, rowLines, spread, wide, windowed, wrapped } from "./rows.ts";
import { type FilesRow, type Frame, listLabel, onShow, openedBy, openedKey, openPaths, pageRow, pageShown, RECENT_SHOWN, rowKey } from "./screen.ts";
import { homeDetail, NEW, NEW_THREAD, NEW_THREAD_KEY, RECENT, SEARCH_DETAIL, TABS_KEY } from "./words.ts";

export interface ListActions {
  /** Open what a row is. */
  open(row: Row): void;
  /** Show the other tab of an agent's list. */
  tab(tab: AgentTab): void;
  files(row: FilesRow): void;
  toggle(path: string): void;
}

/**
 * The open list: for an agent, its sigil, its name and how it stands, which
 * open its page, its two tabs, and the threads of the tab on show. For a room,
 * its name and members and its threads. `notes` are the notes shown here. A
 * click on a row opens it.
 */
export function drawList(frame: Frame, width: number, height: number, notes: readonly string[], actions: ListActions): Line[] {
  const { paint, levels, model } = frame;
  if (levels.search !== undefined) return drawSearch(frame, levels.search, width, height, notes, actions);
  const list = levels.list;
  if (list === undefined || model.open.list === undefined) return [];
  const start: Run[] = list.startable ? hint(wide(width) ? NEW_THREAD : NEW) : [];
  const lines: Line[] = [];

  if (list.ofAgent) {
    const sigil = dots(list.look?.sigil ?? []);
    const pigment = list.off ? undefined : list.look?.pigment;
    const said: Run[][] = [[[list.name, { tone: pigment ?? "ink3", bold: true }]], [[list.about, list.working ? role("busy") : "ink3"]], []];
    // The name and the sigil are a row of the list, the first, which opens the agent's page.
    const row = pageRow(list);
    const open = pageShown(model) && frame.home.file === undefined && onShow(frame.width(), frame.folded, frame.front).includes("item");
    const { on, start: [bar = [" ", "ink"]] } = marking({ focus: frame.front === "list", chosen: isChosen(frame.chosen.list, row), open });
    for (let at = 0; at < 3; at += 1) {
      const art: Run = [sigil[at] ?? "      ", pigment === undefined ? "line2" : `${pigment} mark`];
      const left: Run[] = [bar, art, ["  ", "ink"], ...(said[at] ?? [])];
      const beside = at > 0 ? [] : runsWidth(left) + 2 + runsWidth(start) > width ? start.slice(0, 1) : start;
      lines.push({ text: spread(paint, left, beside, width), on, go: () => actions.open(row), key: rowKey(row) });
    }
    lines.push({ text: "" });
    const offered = list.tabs.map((tab): Run => [` ${tab} `, frame.tab === tab ? { tone: "ink", on: "raise" } : "ink3"]);
    lines.push({
      text: paint.runs([[" ", "ink"], ...offered, ["  ", "ink"], [TABS_KEY, "ink2"]]),
      go: (column) => {
        let end = 1;
        const at = offered.findIndex(([text]) => column < (end += text.length));
        const tab = list.tabs[at];
        if (tab !== undefined) actions.tab(tab);
      },
    });
    lines.push({ text: "" });
    if (levels.files !== undefined) return [...lines, ...drawFiles(frame, levels.files, width, Math.max(0, height - lines.length), notes, actions)];
  } else {
    lines.push({ text: spread(paint, [[" ", "ink"], [list.label, { tone: "ink", bold: true }]], start, width) });
    const about = [list.tag, list.about].filter((part) => part !== undefined).join(" · ");
    lines.push({ text: spread(paint, [[" ", "ink"], [about, "ink3"]], [], width) });
    lines.push({ text: "" });
  }

  for (const note of notes) lines.push(...wrapped(paint, noteRuns(note), width));
  if (notes.length > 0) lines.push({ text: "" });
  if (list.rows.length === 0 && list.pinned.length === 0) {
    const empty = list.empty === undefined ? undefined : list.ofAgent && list.startable && frame.tab === "chat" ? thenStart(list.empty, NEW_THREAD_KEY) : list.empty;
    if (empty !== undefined) lines.push(...wrapped(paint, empty, width, "ink3"));
    if (list.archived === undefined) return lines;
  }

  const listed: Line[] = [];
  if (list.pinned.length > 0) {
    listed.push(label(paint, LABELS.pinned, width));
    for (const each of list.pinned) listed.push(...rowOf(frame, width, each, () => actions.open(each)));
    if (list.rows.length > 0) listed.push({ text: "" });
  }
  const named = listLabel(list);
  if (named !== undefined && list.rows.length > 0) listed.push(label(paint, named, width));
  for (const each of list.rows) listed.push(...rowOf(frame, width, each, () => actions.open(each)));
  const { archived } = list;
  if (archived !== undefined) {
    listed.push({ text: "" }, archivedLine(frame, width, archived.row, () => actions.open(archived.row)));
    if (frame.archived) for (const each of archived.rows) listed.push(...rowOf(frame, width, each, () => actions.open(each)));
  }
  return [...lines, ...windowed(listed, Math.max(0, height - lines.length), (line) => line.key === frame.chosen.list)];
}

/** The row at the foot of a list that opens its archived threads in place, and shuts them: how many, a dotted rule to the edge, and a lantern while an agent works in one. */
function archivedLine(frame: Frame, width: number, row: Row, go: () => void): Line {
  const marks = { focus: frame.front === "list", chosen: isChosen(frame.chosen.list, row), open: false };
  const { on, start } = marking(marks);
  const said: Run[] = [...start, [row.label, marks.focus && marks.chosen ? "ink2" : "ink3"], [" ", "ink"]];
  const rule = Math.max(0, width - runsWidth(said) - (row.working ? 3 : 2));
  const end: Run[] = row.working ? [["▪", lamp(frame.tick)]] : [];
  return { text: spread(frame.paint, [...said, ["┈".repeat(rule), "line2"]], end, width), on, go, key: rowKey(row) };
}

/**
 * A thread: what it is called, bold while something in it is new, with the
 * words that mark it, where it is and when, and against the edge how much is
 * new and a lantern while an agent works there.
 */
function rowOf(frame: Frame, width: number, item: Row, go: () => void): Line[] {
  const marks = { focus: frame.front === "list", chosen: isChosen(frame.chosen.list, item), open: openedKey(frame.model.open.item) === rowKey(item) };
  const name: Run[] = [[item.label, item.unread > 0 ? { tone: "ink", bold: true } : "ink"]];
  for (const tag of item.tags) name.push([" ", "ink"], [` ${tag} `, { tone: "ink3", on: "well" }]);
  return rowLines(frame.paint, width, { name, detail: [[item.detail, "ink3"]], detailAt: "edge", end: rowEnd(frame, item), marks, key: rowKey(item), go });
}

function drawSearch(frame: Frame, search: SearchLevel, width: number, height: number, notes: readonly string[], actions: ListActions): Line[] {
  const { paint } = frame;
  const focus = frame.front === "list";
  const lines: Line[] = [
    { text: spread(paint, [[" ", "ink"], [LABELS.search, { tone: "ink", bold: true }]], [], width) },
    { text: "" },
    { text: fieldLine(paint, { text: search.query, at: frame.searchAt }, width, focus, SEARCH_DETAIL) },
    { text: "" },
  ];
  for (const note of notes) lines.push(...wrapped(paint, noteRuns(note), width));
  const listed: Line[] = [];
  if (search.agents.length > 0) {
    listed.push(...wrapped(paint, agentsTally(search.agents.length), width, "ink3"), { text: "" });
    for (const each of search.agents) {
      const marks = { focus, chosen: isChosen(frame.chosen.list, each), open: false };
      listed.push(...placeLines(frame, width, each, marks, () => actions.open(each)));
    }
    listed.push({ text: "" });
  }
  // Without agents over it, the line that says how many messages there are stays in place while they scroll.
  if (search.said !== undefined) (search.agents.length > 0 ? listed : lines).push(...wrapped(paint, search.said, width, "ink3"), { text: "" });
  listed.push(...search.hits.flatMap((hit, at) => [...(at === 0 ? [] : [{ text: "" }]), ...hitLines(frame, width, hit, search.terms, () => actions.open(hit))]));
  return [...lines, ...windowed(listed, Math.max(0, height - lines.length), (line) => line.key === frame.chosen.list)];
}

function hitLines(frame: Frame, width: number, hit: Hit, terms: readonly string[], go: () => void): Line[] {
  const { paint } = frame;
  const marks = { focus: frame.front === "list", chosen: isChosen(frame.chosen.list, hit), open: frame.model.open.item?.at?.message === hit.id };
  const { on, start } = marking(marks);
  const who: Run = [hit.name, hit.look === undefined ? { tone: "ink", bold: true } : { tone: hit.look.pigment, bold: true }];
  const tags: Run[] = hit.tags.flatMap((tag): Run[] => [[" ", "ink"], [` ${tag} `, { tone: "ink3", on: "well" }]]);
  const head: Run[][] = wide(width)
    ? [[...start, who, [`  ${hit.when}`, "ink3"], [` · ${hit.detail}`, "ink3"], ...tags]]
    : [[...start, who, [`  ${hit.when}`, "ink3"]], [...start, [hit.detail, "ink3"], ...tags]];
  const body = wrapped(paint, foundRuns([[hit.said, "ink2"]], terms), width - 2).slice(0, 2);
  const key = rowKey(hit);
  return [
    ...head.map((runs) => ({ text: spread(paint, runs, [], width), on, go, key })),
    ...body.map((line) => ({ text: `${paint.runs(start)}${line.text.slice(1)}`, on, go, key })),
  ];
}

function drawFiles(frame: Frame, files: FilesLevel, width: number, height: number, notes: readonly string[], actions: ListActions): Line[] {
  const { paint, home } = frame;
  const focus = frame.front === "list";
  const lines: Line[] = [];
  if (files.running) lines.push({ text: fieldLine(paint, home.field, width, focus, homeDetail(files.name)) }, { text: "" });
  for (const note of notes) lines.push(...wrapped(paint, noteRuns(note), width));
  if (notes.length > 0) lines.push({ text: "" });
  if (files.said !== undefined) lines.push(...wrapped(paint, files.said, width, "ink3"), { text: "" });
  const listed: Line[] = [];
  const opened = openPaths(frame);
  const open = (path: string): boolean => opened.includes(path) || opened.includes(`${path}/`);
  const marks = (key: string, path: string | undefined): { on: Line["on"]; start: Run[] } =>
    marking({
      focus,
      chosen: frame.chosen.list === key,
      open:
        path !== undefined &&
        open(path) &&
        onShow(frame.width(), frame.folded, frame.front).includes("item"),
    });
  const twoLines = (row: FilesRow, top: Run[], sub: string, end: string): void => {
    const { on, start } = marks(row.key, "path" in row ? row.path : undefined);
    const go = (): void => actions.files(row);
    listed.push(
      { text: spread(paint, [...start, ...top], end === "" ? [] : [[end, "ink3"]], width), on, go, key: row.key },
      { text: spread(paint, [...start, [sub, "ink3"]], [], width), on, go, key: row.key },
    );
  };
  if (files.terms.length > 0) {
    if (files.files.length > 0) listed.push(label(paint, foundFiles(files.files.length), width));
    for (const file of files.files)
      twoLines(
        { key: `file ${file.path}`, kind: "file", path: file.path, found: files.terms },
        foundRuns([[file.name, "ink"]], files.terms),
        file.folder === "" ? LABELS.home : file.folder,
        file.when,
      );
    if (files.lines.length > 0) listed.push(...(files.files.length > 0 ? [{ text: "" }] : []), label(paint, foundLines(files.lines.length), width));
    for (const line of files.lines)
      twoLines(
        { key: `line ${line.path}:${String(line.line)}`, kind: "file", path: line.path, found: files.terms, line: line.line },
        foundRuns([[line.text, "ink2"]], files.terms),
        line.path,
        "",
      );
    return [...lines, ...windowed(listed, Math.max(0, height - lines.length), (line) => line.key === frame.chosen.list)];
  }
  if (files.running) {
    const { on, start } = marks("recent", undefined);
    listed.push({
      text: spread(paint, [...start, [home.recent ? "▾ " : "▸ ", "ink3"], [RECENT, "ink2"]], [], width),
      on,
      go: () => actions.files({ key: "recent", kind: "recent" }),
      key: "recent",
    });
    if (home.recent) {
      for (const file of files.changed.slice(0, RECENT_SHOWN))
        twoLines(
          { key: `recent ${file.path}`, kind: "file", path: file.path, found: [] },
          [[file.name, "ink"]],
          file.folder === "" ? LABELS.home : file.folder,
          file.when,
        );
    }
    listed.push({ text: "" });
  }
  for (const row of files.tree) {
    const indent = "  ".repeat(row.depth);
    if (row.kind === "none") {
      listed.push({ text: paint.text(`  ${indent}  ${EMPTY}`, "ink3") });
      continue;
    }
    if (row.kind === "note") {
      listed.push(...wrapped(paint, [[row.name, role("caution")]], width));
      continue;
    }
    const end: Run[] = row.end === undefined ? [] : [[row.end, "ink3"]];
    // An empty folder doesn't open, so it has no arrow and the keys pass over it.
    if (row.kind === "empty") {
      listed.push({ text: spread(paint, [["  ", "ink"], [`${indent}  ${row.name}/`, "ink3"]], end, width) });
      continue;
    }
    const target = openedBy(row);
    const { on, start } = marks(target?.key ?? "", target === undefined ? undefined : row.path);
    const mark: Run = row.kind === "folder" ? [row.open ? "▾ " : "▸ ", "ink3"] : ["  ", "ink"];
    const folder = row.kind === "folder" || row.kind === "context";
    const name: Run = folder ? [`${row.name}/`, { tone: "ink", bold: true }] : [row.name, row.kind === "file" ? "ink2" : "ink3"];
    const arrow = 2 + indent.length + 2;
    listed.push({
      text: spread(paint, [...start, [indent, "ink"], mark, name], end, width),
      ...(on === undefined ? {} : { on }),
      ...(target === undefined
        ? {}
        : {
            key: target.key,
            go: (column: number) =>
              target.kind === "folder" && column < arrow ? actions.toggle(target.path) : actions.files(target),
          }),
    });
  }
  return [...lines, ...windowed(listed, Math.max(0, height - lines.length), (line) => line.key === frame.chosen.list)];
}
