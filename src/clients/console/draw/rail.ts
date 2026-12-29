import { visibleWidth } from "@earendil-works/pi-tui";
import { oneLine } from "../../../lib/plain/index.ts";
import { dots, WORDMARK } from "../../look/index.ts";
import { placeKey } from "../../state/index.ts";
import { OUT_OF_DATE, type Recent, type Row, type Section, sectionsOf, versionLine } from "../../view/index.ts";
import { role, type Run, runsWidth, type Tone } from "./paint.ts";
import { isChosen, label, lamp, type Line, marking, type Marks, noteRuns, rowEnd, rowLines, spread, wide, windowed, wrapped } from "./rows.ts";
import { type Frame, rowKey, SEARCH_ROW, sectionRow } from "./screen.ts";
import { updateOffer } from "./words.ts";

/** The wordmark in braille, with a row of dots above it: sixteen cells by three. */
const MARK = dots(["", ...WORDMARK]);

const RECENT_ROWS = 12;

const BEACON = dots(["", "", "....##....", "...####...", "...#..#...", "...#..#...", "...#..#...", "...#..#...", "..######..", "...####...", "...####...", "...####...", "...####...", "...####...", "...####...", "...####...", "..######..", ".########.", "##########", "##########"]);
const TOWER = 5;
const BEAM = { left: ["⢀", "⣀", "⠤", "⠤", "⠶", "⠶"], right: ["⠶", "⠤"] };
const SWEEP = ["left", "front", "right", "away", "away", "away"] as const;

/**
 * The agents and rooms: the wordmark, Shrimpy's version and the release's
 * name, the tide with a lighthouse whose lamp is lit while the client is
 * connected and flickers while any agent works, and whose beam turns while
 * something is new, what is not working, every agent with how it stands and
 * how much is new by it, the rooms and the rooms only read, the newest of
 * recent where there is room, each section shut to one row as the person asks,
 * and at the foot who and where the person is. `notes` are the notes shown
 * here. A click on a row opens it.
 */
export function drawRail(frame: Frame, width: number, height: number, notes: readonly string[], open: (row: Row) => void): Line[] {
  const { top, listed, searchLines, foot, recentOf, recentSection } = railParts(frame, width, notes, open);
  const { paint, levels } = frame;
  const room = roomFor(top, searchLines, foot, height);
  if (recentSection !== undefined && frame.recentRoom > 0) {
    const shown = levels.agents.recent.slice(0, frame.recentRoom);
    listed.push({ text: "" }, ...recentOf(recentSection, shown));
  }
  const shown = windowed(listed, room, (line) => line.key === frame.chosen.agents);
  const lines = [...top, ...shown];
  if (searchLines.length > 0) {
    while (lines.length < height - searchLines.length - (foot.length > 0 ? 2 : 1)) lines.push({ text: "" });
    lines.push(...searchLines);
  }
  if (foot.length > 0) {
    while (lines.length < height - 1) lines.push({ text: "" });
    lines.push({ text: spread(paint, [[" ", "ink"], ...foot], [], width) });
  }
  return lines;
}

export function recentRoomOf(frame: Frame, width: number, height: number, notes: readonly string[]): number {
  const { top, listed, searchLines, foot, recentSection } = railParts(frame, width, notes, () => undefined);
  if (recentSection === undefined || frame.levels.agents.recent.length === 0) return 0;
  const each = wide(width) ? 1 : 2;
  return Math.max(0, Math.min(RECENT_ROWS, Math.floor((roomFor(top, searchLines, foot, height) - listed.length - 2) / each)));
}

const roomFor = (top: readonly Line[], searchLines: readonly Line[], foot: readonly Run[], height: number): number =>
  Math.max(0, height - top.length - (foot.length > 0 ? 2 : 0) - (searchLines.length > 0 ? searchLines.length + 1 : 0));

function railParts(frame: Frame, width: number, notes: readonly string[], open: (row: Row) => void) {
  const { paint, levels, model } = frame;
  const { agents } = levels;
  const [lead, release] = versionLine();
  const named: Run = [release, { tone: "ink2", italic: true }];
  const heading: Run[][] = MARK.map((line) => [[line, "ink"]]);
  // A long version, such as a release candidate's, would cut the release's name, so the name takes a line of its own.
  if (visibleWidth(` ${lead}${release}`) <= width - TOWER - 2) heading.push([[lead, "ink3"], named]);
  else heading.push([[lead.replace(/ · $/, ""), "ink3"]], [named]);
  heading.push(water(frame, width - TOWER - 3));
  const working = agents.rows.some((each) => each.kind === "agent" && each.working);
  const beacon = lighthouse(frame, working, agents.stale ? 0 : agents.unread, Math.min(BEAM.left.length, width - 4 - visibleWidth(MARK[0] ?? "") - 2));
  const under = heading.length - beacon.length;
  const top: Line[] = [{ text: "" }, ...heading.map((line, at) => ({ text: spread(paint, [[" ", "ink"], ...line], beacon[at - under] ?? [], width) })), { text: "" }];
  for (const note of notes) top.push(...wrapped(paint, noteRuns(note), width));
  if (agents.update !== undefined) {
    const [before, key, after] = updateOffer(agents.update);
    top.push(...wrapped(paint, [[before, "ink2"], [key, { tone: "ink", bold: true }], [after, "ink2"]], width));
  }
  if (agents.empty !== undefined) top.push(...wrapped(paint, agents.empty, width, "ink3"));
  if (notes.length > 0 || agents.empty !== undefined || agents.update !== undefined) top.push({ text: "" });

  const focus = frame.front === "agents";
  const openKey = model.open.list === undefined ? undefined : placeKey(model.open.list);
  const rowOf = (item: Row): Line[] => {
    const running = item.kind !== "agent" || frame.running.has(item.id);
    const name: Run =
      item.kind === "agent"
        ? [item.label, running && item.look !== undefined ? { tone: item.look.pigment, bold: true } : "ink3"]
        : [item.label, item.kind === "search" ? "ink2" : { tone: "ink", bold: true }];
    const marks = { focus, chosen: isChosen(frame.chosen.agents, item), open: openKey === rowKey(item) };
    const detail: Run = [item.detail, item.working ? role("busy") : "ink3"];
    return rowLines(paint, width, { name: [name], detail: [detail], detailAt: "column", end: rowEnd(frame, item), marks, key: rowKey(item), go: () => open(item) });
  };
  const recentOf = (item: Recent): Line[] => {
    const marks = { focus, chosen: isChosen(frame.chosen.agents, item), open: false };
    const name: Run[] = [[item.label, item.unread > 0 ? { tone: "ink", bold: true } : "ink"]];
    for (const tag of item.tags) name.push([" ", "ink"], [` ${tag} `, { tone: "ink3", on: "well" }]);
    const where: Run = [item.where, item.look === undefined ? "ink3" : item.look.pigment];
    const detail: Run[] = item.detail === "" ? [where] : [where, [` · ${item.detail}`, "ink3"]];
    return rowLines(paint, width, { name, detail, detailAt: "edge", end: rowEnd(frame, item), marks, key: rowKey(item), go: () => open(item) });
  };
  const sectionOf = <T extends Row>(section: Section, rows: readonly T[], draw: (item: T) => Line[]): Line[] => {
    const row = sectionRow(section);
    if (!frame.shut.has(section.name)) return [{ ...label(paint, section.name, width), go: () => open(row) }, ...rows.flatMap(draw)];
    return [shutLine(frame, width, section, { focus, chosen: isChosen(frame.chosen.agents, row), open: false }, () => open(row))];
  };
  const [agentSection, roomSection, recentSection] = sectionsOf(agents);
  const listed: Line[] = [];
  for (const section of [agentSection, roomSection]) {
    if (section === undefined || section.rows.length === 0) continue;
    if (listed.length > 0) listed.push({ text: "" });
    listed.push(...sectionOf(section, section.rows, rowOf));
  }

  const me = model.me === undefined ? undefined : oneLine(model.me.name);
  const foot: Run[] = me === undefined ? [] : [["○ ", "ink3"], [me, "ink2"]];
  if (me !== undefined && frame.machine !== undefined) foot.push([` · ${oneLine(frame.machine)}`, "ink3"]);
  if (agents.stale) foot.push([` · ${OUT_OF_DATE}`, "ink3"]);
  const searchLines = agents.rows.length > 0 ? rowOf(SEARCH_ROW) : [];
  return { top, listed, searchLines, foot, recentSection, recentOf: (section: Section, rows: readonly Recent[]) => sectionOf(section, rows, recentOf) };
}

function shutLine(frame: Frame, width: number, section: Section, marks: Marks, go: () => void): Line {
  const { on, start } = marking(marks);
  const said: Run[] = [...start, [`${section.name} · ${String(section.rows.length)}`, marks.focus && marks.chosen ? "ink2" : "ink3"], [" ", "ink"]];
  const end = section.unread > 0 || section.working ? rowEnd(frame, section) : [];
  const rule = Math.max(0, width - runsWidth(said) - (end.length > 0 ? runsWidth(end) + 3 : 2));
  return { text: spread(frame.paint, [...said, ["┈".repeat(rule), "line2"]], end, width), on, go, key: rowKey(sectionRow(section)) };
}

function water(frame: Frame, cells: number): Run[] {
  const flow = Math.floor(frame.tick / 4);
  return Array.from({ length: Math.max(0, cells) }, (_, at): Run => {
    const phase = (((at + flow) % 9) + 9) % 9;
    return phase < 4 ? ["─", phase < 2 ? "tide2" : "tide"] : phase === 5 || phase === 6 ? ["┈", "tide"] : [" ", "ink"];
  });
}

function lighthouse(frame: Frame, working: boolean, fresh: number, reach: number): Run[][] {
  const steady: Tone = frame.levels.agents.connected ? "lamp" : "line2";
  const turn = fresh > 0 ? (SWEEP[Math.floor(frame.tick / 3) % SWEEP.length] ?? "away") : "away";
  const beam = role("fresh", true);
  return BEACON.map((line, at) => {
    const cells = Array.from({ length: line.length }, (_, column): Run => {
      const cell = line.charAt(column);
      return [cell === "\u2800" ? " " : cell, at < BEACON.length - 1 ? "ink3" : "line2"];
    });
    if (at !== 1) return cells;
    const shown = BEAM.left.slice(BEAM.left.length - Math.max(0, reach));
    const lead: Run[] = shown.slice(0, -2).map((cell) => [turn === "left" ? cell : " ", turn === "left" ? beam : "ink"]);
    if (turn === "left") shown.slice(-2).forEach((cell, step) => (cells[step] = [cell, beam]));
    const light: Tone = turn === "front" || (!working && turn !== "away") ? beam : working ? lamp(frame.tick) : steady;
    cells[2] = ["▪", light];
    if (turn === "right") BEAM.right.forEach((cell, step) => (cells[3 + step] = [cell, beam]));
    if (turn === "front") {
      cells[1] = ["⠰", beam];
      cells[3] = ["⠆", beam];
    }
    return [...lead, ...cells];
  });
}
