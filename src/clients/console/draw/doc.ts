import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { type ContextPage, EMPTY, EMPTY_FOLDER, FOLDER_ORDERS, foundIn, inFolder, LINKED_FROM, type DocLevel, type Md, type MdElement, type Shown, skippedFiles } from "../../view/index.ts";
import { cutRuns, type Paint, role, type Run, runsWidth, type Style, type Tone } from "./paint.ts";
import type { PageLine } from "./page.ts";
import { FOUND, marking, spread } from "./rows.ts";
import { SVG_NOT_SHOWN } from "./words.ts";

export type DocTarget =
  | { key: string; kind: "link"; path: string; heading: string | undefined }
  | { key: string; kind: "details" }
  | { key: string; kind: "row"; path: string }
  | { key: string; kind: "sort"; sort: "name" | "changed" };

export interface DocState {
  chosen: string | undefined;
  focus: boolean;
  folds: ReadonlySet<string> | "open";
  sort: "name" | "changed";
  source: boolean;
  found: readonly string[];
}

export interface DocActions {
  open(target: DocTarget): void;
  picture(path: string, width: number): readonly string[] | undefined;
}

export interface DocLines {
  lines: PageLine[];
  targets: DocTarget[];
  found: number | undefined;
  /** The line of each heading, and of the start of each file on the page of `context/`, by `placeIn`. */
  headings: ReadonlyMap<string, number>;
  starts: readonly number[];
}

/** What `headings` calls a heading of `file` on the page of `context/`, or the start of the file. A heading of a page that is one file goes by its own name. */
export const placeIn = (file: string, heading = ""): string => `${file}#${heading}`;

const MARK = "⁤";
const FOUND_AT = "⁡";

interface Drawing {
  paint: Paint;
  width: number;
  follows: boolean;
  state: DocState;
  actions: DocActions;
  targets: DocTarget[];
  lines: PageLine[];
  found: number | undefined;
  headings: Map<string, number>;
  starts: number[];
  links: number;
  folds: number;
  /** The file being drawn, on the page of `context/`. */
  file: string | undefined;
}

const merged = (style: Style | Tone, more: Style): Style => ({ ...(typeof style === "string" ? { tone: style } : style), ...more });

const textOf = (nodes: readonly Md[]): string => nodes.map((node) => (typeof node === "string" ? node : textOf(node.children))).join("");

function saysAddress(words: string, href: string): boolean {
  if (words === href || `mailto:${words}` === href) return true;
  try {
    return new URL(words).href === href;
  } catch {
    return false;
  }
}

const chosenHere = (drawing: Drawing, key: string): boolean =>
  drawing.state.focus && drawing.state.chosen === key;

function inline(drawing: Drawing, nodes: readonly Md[], style: Style | Tone, out: Run[]): void {
  for (const node of nodes) {
    if (typeof node === "string") {
      out.push([node, style]);
      continue;
    }
    switch (node.tag) {
      case "strong":
      case "b":
        inline(drawing, node.children, merged(style, { bold: true }), out);
        break;
      case "em":
      case "i":
      case "q":
      case "var":
        inline(drawing, node.children, merged(style, { italic: true }), out);
        break;
      case "del":
      case "s":
        inline(drawing, node.children, merged(style, { strike: true }), out);
        break;
      case "code":
      case "samp":
      case "tt":
        inline(drawing, node.children, merged(style, { tone: role("code") }), out);
        break;
      case "kbd":
        out.push([" ", { on: "well" }]);
        inline(drawing, node.children, merged(style, { on: "well" }), out);
        out.push([" ", { on: "well" }]);
        break;
      case "sup":
        out.push(["^", style]);
        inline(drawing, node.children, style, out);
        break;
      case "sub":
        out.push(["_", style]);
        inline(drawing, node.children, style, out);
        break;
      case "found":
        out.push([FOUND_AT, style]);
        inline(drawing, node.children, FOUND, out);
        break;
      case "mark":
        inline(drawing, node.children, merged(style, { tone: "sand" }), out);
        break;
      case "br":
        out.push(["\n", style]);
        break;
      case "picture":
        if (node.link === undefined) out.push([`▣ ${node.alt ?? node.path ?? ""}`, merged(style, { tone: "ink3" })]);
        else link(drawing, { ...node.link, children: [`▣ ${node.alt ?? node.path ?? ""}`] }, style, out);
        break;
      case "mention":
        inline(drawing, node.children, merged(style, { tone: node.pigment as Tone, bold: true }), out);
        break;
      case "gone":
        inline(drawing, node.children, merged(style, { tone: "ink3", underline: true }), out);
        break;
      case "a":
        link(drawing, node, style, out);
        break;
      default:
        inline(drawing, node.children, style, out);
    }
  }
}

const addressOf = (link: MdElement): string | undefined =>
  link.href ?? (link.path === undefined ? undefined : `${link.path}${link.heading === undefined ? "" : `#${link.heading}`}`);

function link(drawing: Drawing, node: MdElement, style: Style | Tone, out: Run[]): void {
  if (node.path === undefined || !drawing.follows) {
    inline(drawing, node.children, merged(style, { tone: role("link"), underline: true }), out);
    const address = addressOf(node);
    if (address !== undefined && !saysAddress(textOf(node.children), address)) out.push([` (${address})`, merged(style, { tone: "ink3" })]);
    return;
  }
  const { key } = linkTarget(drawing, node.path, node.heading);
  out.push([MARK, style]);
  const chosen = chosenHere(drawing, key);
  inline(
    drawing,
    node.children,
    merged(style, chosen ? { tone: "ink", bold: true, underline: true, on: "raise" } : { tone: role("link"), underline: true }),
    out,
  );
}

function linkTarget(drawing: Drawing, path: string, heading: string | undefined): DocTarget {
  const target: DocTarget = { key: `link:${String(drawing.links++)}:${path}`, kind: "link", path, heading };
  drawing.targets.push(target);
  return target;
}

const targeting = (drawing: Drawing, target: DocTarget | undefined): Partial<PageLine> =>
  target === undefined ? {} : { key: target.key, go: () => drawing.actions.open(target), bar: marking({ focus: true, chosen: chosenHere(drawing, target.key), open: false }).start[0] };

function push(drawing: Drawing, line: PageLine): void {
  if (drawing.found === undefined && line.text.includes(FOUND_AT)) drawing.found = drawing.lines.length;
  drawing.lines.push({ ...line, text: line.text.replaceAll(FOUND_AT, "").replaceAll(MARK, "") });
}

function said(drawing: Drawing, runs: readonly Run[], lead = "", hang = lead): void {
  const { paint, width } = drawing;
  const painted = paint.runs(runs);
  let at = drawing.targets.length - (painted.split(MARK).length - 1);
  const room = Math.max(1, width - Math.max(visibleWidth(lead), visibleWidth(hang)));
  for (const part of painted.split("\n")) {
    wrapTextWithAnsi(part, room).forEach(
      (line, index) => {
        const marks = line.split(MARK).length - 1;
        const held = drawing.targets.slice(at, at + marks);
        at += marks;
        const target = held.find((each) => chosenHere(drawing, each.key)) ?? held[0];
        push(drawing, { text: `${index === 0 ? lead : hang}${line}`, ...targeting(drawing, target) });
      },
    );
  }
}

function targetLines(drawing: Drawing, runs: readonly Run[], lead: string, hang: string, target: DocTarget): void {
  const { paint, width } = drawing;
  const room = Math.max(1, width - Math.max(visibleWidth(lead), visibleWidth(hang)));
  wrapTextWithAnsi(paint.runs(runs), room).forEach((line, index) => push(drawing, { text: `${index === 0 ? lead : hang}${line}`, ...targeting(drawing, target) }));
}

const cut = (drawing: Drawing, runs: readonly Run[], lead = ""): string => `${lead}${drawing.paint.runs(cutRuns(runs, Math.max(1, drawing.width - visibleWidth(lead))))}`;

function blocks(drawing: Drawing, nodes: readonly Md[], lead = ""): void {
  const loose: Md[] = [];
  const flush = (): void => {
    if (loose.length === 0) return;
    const runs: Run[] = [];
    inline(drawing, loose.splice(0), "ink", runs);
    if (runs.some(([text]) => text.trim() !== "")) said(drawing, runs, lead);
  };
  for (const node of nodes) {
    if (typeof node === "string" || !BLOCK.has(node.tag)) {
      loose.push(node);
      continue;
    }
    flush();
    block(drawing, node, lead);
  }
  flush();
}

const BLOCK = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "blockquote",
  "pre",
  "div",
  "section",
  "details",
  "summary",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "hr",
]);

const pictureOf = (node: Md): MdElement | undefined => (typeof node !== "string" && node.tag === "picture" ? node : undefined);

function pictures(drawing: Drawing, nodes: readonly MdElement[], lead: string): void {
  for (const node of nodes) {
    const name = node.alt ?? node.path ?? "";
    const drawn = node.path === undefined ? undefined : drawing.actions.picture(node.path, Math.max(1, drawing.width - visibleWidth(lead)));
    const to = node.link?.path === undefined || !drawing.follows ? undefined : linkTarget(drawing, node.link.path, node.link.heading);
    const chosen = to !== undefined && chosenHere(drawing, to.key);
    const named: Style | Tone =
      node.link === undefined ? (drawn === undefined ? "ink2" : "ink3") : chosen ? { tone: "ink", bold: true, underline: true, on: "raise" } : { tone: role("link"), underline: true };
    const written = to === undefined && node.link !== undefined ? addressOf(node.link) : undefined;
    const address: Run[] = written === undefined ? [] : [[` (${written})`, "ink3"]];
    if (drawn !== undefined) for (const text of drawn) push(drawing, { text: `${lead}${text}`, ...targeting(drawing, to) });
    push(drawing, { text: cut(drawing, [...(drawn === undefined ? [["▣ ", "ink3"] as Run] : []), [name, named], ...address], lead), ...targeting(drawing, to) });
  }
}

/** An empty line under what is drawn so far, unless there is one already. */
function gap({ lines }: Drawing): void {
  if (lines.length > 0 && lines.at(-1)?.text.trim() !== "") lines.push({ text: "" });
}

function block(drawing: Drawing, node: MdElement, lead: string): void {
  const { paint, lines } = drawing;
  switch (node.tag) {
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      gap(drawing);
      if (node.heading !== undefined) {
        const place = drawing.file === undefined ? node.heading : placeIn(drawing.file, node.heading);
        if (!drawing.headings.has(place)) drawing.headings.set(place, lines.length);
      }
      const runs: Run[] = [];
      inline(drawing, node.children, { tone: "ink", bold: true, underline: node.tag === "h1" }, runs);
      said(drawing, runs, lead);
      return;
    }
    case "p": {
      gap(drawing);
      const shown = node.children.filter((child) => typeof child !== "string" || child.trim() !== "");
      const drawn = shown.map(pictureOf);
      if (shown.length > 0 && drawn.every((each) => each !== undefined)) {
        pictures(drawing, drawn, lead);
        return;
      }
      const runs: Run[] = [];
      inline(drawing, node.children, "ink", runs);
      said(drawing, runs, lead);
      return;
    }
    case "pre": {
      gap(drawing);
      for (const line of textOf(node.children).replace(/\n$/, "").split("\n")) said(drawing, [[line, role("code")]], `${lead}  `);
      return;
    }
    case "blockquote":
      gap(drawing);
      blocks(drawing, node.children, `${lead}${paint.text("▏ ", "line2")}`);
      return;
    case "ul":
    case "ol": {
      gap(drawing);
      let number = node.start ?? 1;
      for (const item of node.children) {
        if (typeof item === "string" || item.tag !== "li") continue;
        const bullet = node.tag === "ol" ? `${String(number++)}. ` : "• ";
        const start = lines.length;
        blocks(drawing, item.children, `${lead}${" ".repeat(visibleWidth(bullet))}`);
        const first = lines.slice(start).find((line) => line.text !== "");
        if (first !== undefined) first.text = `${lead}${paint.text(bullet, "ink3")}${first.text.slice(lead.length + visibleWidth(bullet))}`;
      }
      return;
    }
    case "details": {
      gap(drawing);
      const key = `details:${String(drawing.folds++)}`;
      const target: DocTarget = { key, kind: "details" };
      drawing.targets.push(target);
      const open = drawing.state.folds === "open" || (node.open === true) !== drawing.state.folds.has(key);
      const summary = node.children.find((child): child is MdElement => typeof child !== "string" && child.tag === "summary");
      const runs: Run[] = [];
      inline(drawing, summary?.children ?? ["Details"], "ink2", runs);
      const chosen = chosenHere(drawing, key);
      targetLines(drawing, [[open ? "▾ " : "▸ ", "ink3"], ...runs.map(([text, style]): Run => [text, chosen ? merged(style, { tone: "ink", on: "raise" }) : style])], lead, `${lead}  `, target);
      if (open) blocks(drawing, node.children.filter((child) => child !== summary), `${lead}  `);
      return;
    }
    case "table":
      gap(drawing);
      table(drawing, rowsOf(node), lead);
      return;
    case "hr":
      gap(drawing);
      push(drawing, { text: `${lead}${paint.text("┈".repeat(Math.max(1, drawing.width - visibleWidth(lead))), "line2")}` });
      return;
    case "dt": {
      const runs: Run[] = [];
      inline(drawing, node.children, { tone: "ink", bold: true }, runs);
      said(drawing, runs, lead);
      return;
    }
    case "dd":
      blocks(drawing, node.children, `${lead}  `);
      return;
    default:
      blocks(drawing, node.children, lead);
  }
}

function table(drawing: Drawing, rows: readonly MdElement[][], lead: string): void {
  const styleOf = (cell: MdElement): Style | Tone => (cell.tag === "th" ? { tone: "ink", bold: true } : "ink");
  const measure: Drawing = { ...drawing, targets: [] };
  const cells = rows.map((row) =>
    row.map((cell) => {
      const runs: Run[] = [];
      inline(measure, cell.children, styleOf(cell), runs);
      return runs;
    }),
  );
  const columns = Math.max(0, ...rows.map((row) => row.length));
  const widths = Array.from({ length: columns }, (_, column) => Math.max(0, ...cells.map((row) => runsWidth(row[column] ?? []))));
  const across = widths.reduce((sum, each) => sum + each, 0) + 2 * Math.max(0, columns - 1);
  const lined = cells.some((row) => row.some((runs) => runs.some(([text]) => text.includes("\n"))));
  rows.forEach((row, at) => {
    const runs: Run[] = [];
    row.forEach((cell, column) => {
      const from = runs.length;
      if (column > 0) runs.push(lined || across > drawing.width - visibleWidth(lead) ? [" │ ", "line2"] : ["  ", "ink"]);
      inline(drawing, cell.children, styleOf(cell), runs);
      if (!lined && across <= drawing.width - visibleWidth(lead) && column < row.length - 1)
        runs.push([" ".repeat(Math.max(0, (widths[column] ?? 0) - runsWidth(runs.slice(from + (column > 0 ? 1 : 0))))), "ink"]);
    });
    if (lined || across > drawing.width - visibleWidth(lead)) said(drawing, runs, lead, `${lead}  `);
    else {
      said(drawing, runs, lead);
      if (at === 0 && row.every((cell) => cell.tag === "th")) push(drawing, { text: `${lead}${drawing.paint.text("─".repeat(across), "line2")}` });
    }
  });
}

function rowsOf(table: MdElement): MdElement[][] {
  const rows: MdElement[][] = [];
  const walk = (nodes: readonly Md[]): void => {
    for (const node of nodes) {
      if (typeof node === "string") continue;
      if (node.tag === "tr") rows.push(node.children.filter((cell): cell is MdElement => typeof cell !== "string" && (cell.tag === "th" || cell.tag === "td")));
      else walk(node.children);
    }
  };
  walk(table.children);
  return rows;
}

function rowLine(drawing: Drawing, path: string, runs: readonly Run[], end: string): void {
  const { paint, width } = drawing;
  const key = drawing.file === undefined ? `row:${path}` : `row:${drawing.file}:${path}`;
  const target: DocTarget = { key, kind: "row", path };
  drawing.targets.push(target);
  const { on, start } = marking({ focus: drawing.state.focus, chosen: drawing.state.chosen === key, open: false });
  const text = spread(paint, runs, end === "" ? [] : [[end, "ink3"]], width + 1);
  push(drawing, { text, key, go: () => drawing.actions.open(target), bar: start[0], ...(on === undefined ? {} : { on }) });
}

function sortLine(drawing: Drawing, path: string): void {
  const { paint, width, state } = drawing;
  const key = "sort";
  const target: DocTarget = { key, kind: "sort", sort: state.sort === "name" ? "changed" : "name" };
  drawing.targets.push(target);
  const where: Run = [`${inFolder(path)}  `, "ink3"];
  const orders = FOLDER_ORDERS.map((order): Run => [`${order} `, order === state.sort ? { tone: "ink", underline: true } : "ink3"]);
  const runs = cutRuns([where, ...orders], width);
  const { on, start } = marking({ focus: state.focus, chosen: state.chosen === key, open: false });
  const go = (column: number): void => {
    let end = 1 + runsWidth([where]);
    const order = FOLDER_ORDERS.find((_, at) => column < (end += visibleWidth(orders[at]?.[0] ?? "")));
    drawing.actions.open(order === undefined || column <= runsWidth([where]) ? target : { ...target, sort: order });
  };
  push(drawing, { text: paint.runs(runs), key, go, bar: start[0], ...(on === undefined ? {} : { on }) });
}

const NO_ACTIONS: DocActions = { open: () => undefined, picture: () => undefined };

export function markdownLines(paint: Paint, doc: readonly Md[], width: number): string[] {
  const state: DocState = { chosen: undefined, focus: false, folds: "open", sort: "name", source: false, found: [] };
  const drawing: Drawing = { paint, width, follows: false, state, actions: NO_ACTIONS, targets: [], lines: [], found: undefined, headings: new Map(), starts: [], links: 0, folds: 0, file: undefined };
  blocks(drawing, doc);
  return drawing.lines.map((line) => line.text);
}

export function docLines(paint: Paint, doc: DocLevel, width: number, state: DocState, actions: DocActions): DocLines {
  const drawing: Drawing = { paint, width, follows: true, state, actions, targets: [], lines: [{ text: "" }], found: undefined, headings: new Map(), starts: [], links: 0, folds: 0, file: undefined };
  const { shown } = doc;
  if (shown !== undefined) bodyLines(drawing, doc, shown, true);
  if (doc.context !== undefined) contextLines(drawing, doc.context);
  else if (doc.folder) {
    if (doc.readme !== undefined) blocks(drawing, doc.readme.doc);
    if (drawing.lines.length > 1) drawing.lines.push({ text: "" });
    sortLine(drawing, doc.path);
    if (doc.rows.length === 0) push(drawing, { text: paint.text(`  ${EMPTY}`, "ink3") });
    for (const row of doc.rows) {
      if (row.empty) {
        push(drawing, { text: spread(paint, [[`  ${row.name}/`, "ink3"]], [[EMPTY_FOLDER, "ink3"]], width + 1) });
        continue;
      }
      const name: Run = row.folder ? [`▸ ${row.name}/`, { tone: "ink", bold: true }] : [`  ${row.name}`, "ink2"];
      rowLine(drawing, row.path, [name], [row.size, row.when].filter((part) => part !== undefined).join("  "));
    }
  }
  if (shown !== undefined && shown.kind !== "note") linkedLines(drawing, doc.from);
  return { lines: drawing.lines, targets: drawing.targets, found: drawing.found, headings: drawing.headings, starts: drawing.starts };
}

/** What a file holds: its text as it reads or as it is written, its picture, or why it isn't shown. `sought` is whether it is the file that was opened, whose lines the words found are marked in. */
function bodyLines(drawing: Drawing, file: Pick<DocLevel, "path" | "leaf" | "sub">, shown: Shown, sought: boolean): void {
  const { paint, width, state, actions } = drawing;
  const named = (): void => push(drawing, { text: cut(drawing, [["▣ ", "ink3"], [file.leaf, "ink"], [`  ${file.sub}`, "ink3"]]) });
  const written = (text: string): void => {
    for (const line of text.split("\n")) {
      if (sought) drawing.starts.push(drawing.lines.length);
      said(drawing, foundIn(line, sought ? state.found : []).flatMap((part): Run[] => (part.found ? [[FOUND_AT, "ink2"], [part.text, FOUND]] : [[part.text, "ink2"]])));
    }
  };
  switch (shown.kind) {
    case "note":
      for (const line of wrapTextWithAnsi(paint.text(shown.note, role("caution")), width)) push(drawing, { text: line });
      return;
    case "empty":
      push(drawing, { text: paint.text(EMPTY, "ink3") });
      return;
    case "text":
      written(shown.text);
      return;
    case "markdown":
      if (state.source) return written(shown.source);
      if (shown.front !== undefined) for (const line of shown.front.split("\n")) said(drawing, [[line, "ink3"]], paint.text("▏ ", "line2"));
      blocks(drawing, shown.doc);
      return;
    case "svg":
      if (state.source) return written(shown.source);
      named();
      drawing.lines.push({ text: "" });
      said(drawing, [[SVG_NOT_SHOWN, "ink3"]]);
      return;
    case "picture": {
      const drawn = actions.picture(file.path, width);
      if (drawn === undefined) named();
      else for (const text of drawn) push(drawing, { text });
    }
  }
}

function linkedLines(drawing: Drawing, from: readonly string[] | undefined): void {
  if (from === undefined || from.length === 0) return;
  gap(drawing);
  push(drawing, { text: cut(drawing, [[LINKED_FROM, "ink3"]]) });
  for (const path of from) rowLine(drawing, path, [[path, "ink2"]], "");
}

/** A dotted rule across the page, between what it is over and what is said of that at its end. */
function ruleLine(drawing: Drawing, over: Run, end: string): void {
  const { paint, width } = drawing;
  const tail: Run[] = end === "" ? [] : [[` ${end}`, "ink3"]];
  const named = cutRuns([over], Math.max(1, width - runsWidth(tail) - 4));
  const dots = Math.max(0, width - runsWidth(named) - runsWidth(tail) - 1);
  push(drawing, { text: paint.runs([...named, [` ${"┈".repeat(dots)}`, "line2"], ...tail]) });
}

/** `context/` as one page: each file the agent reads under a rule with its path, in the agent's order, then what the agent skips. */
function contextLines(drawing: Drawing, page: ContextPage): void {
  const { paint, lines, width } = drawing;
  for (const { path, sub, shown, from } of page.files) {
    gap(drawing);
    drawing.file = path;
    drawing.headings.set(placeIn(path), lines.length);
    ruleLine(drawing, [path, { tone: "ink", bold: true }], sub);
    lines.push({ text: "" });
    if (shown !== undefined) bodyLines(drawing, { path, leaf: path, sub }, shown, path === page.at);
    linkedLines(drawing, from);
  }
  drawing.file = undefined;
  if (page.skipped.length === 0) return;
  gap(drawing);
  ruleLine(drawing, [skippedFiles(page.skipped.length), "ink3"], "");
  for (const row of page.skipped) {
    if (row.opens) rowLine(drawing, row.path, [[row.name, "ink2"]], row.reason);
    else push(drawing, { text: spread(paint, [[row.name, "ink3"]], [[row.reason, "ink3"]], width + 1) });
  }
}
