import { Markdown, type MarkdownTheme, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { ToolStatus } from "../../../contracts/agent/index.ts";
import { nameKey } from "../../../contracts/gateway/index.ts";
import {
  type AgentWork,
  FIRED,
  type FileRow,
  type ImageShown,
  type InFull,
  type Look,
  type Mention,
  type MessageRow,
  NEW_SINCE_SHORT,
  OUT_OF_DATE_MARK,
  reactionsLine,
  type Step,
  type WakeRow,
  withMentions,
} from "../../view/index.ts";
import { type Paint, role, type Run, runsWidth, type Style, type Tone, type Wool } from "./paint.ts";
import { FILE_MARK, hintRuns, PICTURE_MARK, spread } from "./rows.ts";
import { inFullHints } from "./words.ts";

/** The mark before how a tool call stands, and its tone, by how it stands. */
const MARKS: Record<ToolStatus, [mark: string, tone: Tone]> = {
  pending: ["○", "ink3"],
  running: ["▪", role("busy")],
  done: ["✓", role("good")],
  error: ["✗", role("bad")],
  interrupted: ["!", role("bad")],
};

function markdownTheme(paint: Paint): MarkdownTheme {
  const as =
    (style: Style | Tone) =>
    (text: string): string =>
      paint.text(text, style);
  // Code is shown as it was written, so a mention in it is not marked.
  const asCode =
    (style: Style | Tone) =>
    (text: string): string =>
      paint.text(text.replace(MENTION_ENDS, ""), style);
  return {
    heading: as({ tone: "ink", bold: true }),
    link: as(role("link")),
    linkUrl: as("ink3"),
    code: asCode(role("code")),
    codeBlock: asCode({ tone: "ink2", on: "well" }),
    codeBlockBorder: as("line2"),
    quote: as({ tone: "ink3", italic: true }),
    quoteBorder: as("line2"),
    hr: as("line2"),
    listBullet: as("ink3"),
    bold: as({ bold: true }),
    italic: as({ italic: true }),
    strikethrough: as({ strike: true }),
    underline: as({ underline: true }),
  };
}

/** How a mention of an agent is drawn: in its pigment, bold. */
const mentionStyle = (look: Look): Style => ({ tone: look.pigment, bold: true });

/** Runs of `text`, with each `@name` of an agent in `mentions` in its pigment, and the rest in `style`. */
const mentionRuns = (text: string, mentions: readonly Mention[], style: Style | Tone): Run[] =>
  withMentions(text, mentions).map((part) => (typeof part === "string" ? [part, style] : [part.mention, mentionStyle(part.look)]));

/**
 * What a mention in Markdown is set between until it is drawn: characters
 * that take no cells, which Markdown reads as text, even in a link's address.
 */
const MENTION_OPEN = "\u2060";
const MENTION_CLOSE = "\u2061";
const MENTION_ENDS = /[\u2060\u2061]/g;
const BRACKETED = /\u2060([^\u2061]*)\u2061/g;

/** Markdown with each `@name` of an agent in `mentions` set between the marks. */
const bracketed = (source: string, mentions: readonly Mention[]): string =>
  withMentions(source, mentions)
    .map((part) => (typeof part === "string" ? part : `${MENTION_OPEN}${part.mention}${MENTION_CLOSE}`))
    .join("");

/**
 * Markdown's lines with each mention set between the marks drawn in its
 * agent's pigment. A name with a space in it can be wrapped onto the next line,
 * so the lines are read as one.
 */
function painted(paint: Paint, lines: readonly string[], mentions: readonly Mention[]): string[] {
  const looks = new Map(mentions.map(({ name, look }) => [nameKey(name), look]));
  const joined = lines.join("\n").replace(BRACKETED, (whole, inner: string) => {
    const look = looks.get(nameKey(stripTerminalSequences(inner).replace(/\s*\n\s*/g, " ").slice(1)));
    return look === undefined ? inner : inner.split("\n").map((part) => paint.text(part, mentionStyle(look))).join("\n");
  });
  return joined.replace(MENTION_ENDS, "").split("\n");
}

/**
 * What agents wrote, as Markdown drawn at a width, with each `@name` of an
 * agent it mentions in that agent's pigment: each text is made once and kept
 * while it is drawn, and what was not drawn since the last `sweep` is let go.
 */
export class Prose {
  #kept = new Map<string, Markdown>();
  #used = new Set<string>();
  #wool: Wool | undefined;

  lines(paint: Paint, text: string, width: number, mentions: readonly Mention[] = []): readonly string[] {
    if (paint.wool !== this.#wool) {
      this.#kept.clear();
      this.#wool = paint.wool;
    }
    const key = [text, ...mentions.map(({ name, look }) => `${name} ${look.pigment}`)].join("\u0000");
    let markdown = this.#kept.get(key);
    if (markdown === undefined) {
      markdown = new Markdown(text, 0, 0, markdownTheme(paint), undefined, mentions.length === 0 ? {} : { transform: (source) => bracketed(source, mentions) });
      this.#kept.set(key, markdown);
    }
    this.#used.add(key);
    const lines = markdown.render(Math.max(1, width));
    return mentions.length === 0 ? lines : painted(paint, lines, mentions);
  }

  sweep(): void {
    for (const text of this.#kept.keys()) if (!this.#used.has(text)) this.#kept.delete(text);
    this.#used.clear();
  }
}

/** Plain text in a style, or runs, wrapped to `width`. */
export const wrap = (paint: Paint, text: string | readonly Run[], width: number, style: Style | Tone = "ink"): string[] =>
  wrapTextWithAnsi(typeof text === "string" ? paint.text(text, style) : paint.runs(text), Math.max(1, width));

/** Lines moved `cells` in. */
const indent = (lines: readonly string[], cells: number): string[] => lines.map((line) => `${" ".repeat(cells)}${line}`);

/** Runs as one line, cut to `width` with a mark where they were cut. */
const oneOf = (paint: Paint, runs: readonly Run[], width: number): string => truncateToWidth(paint.runs(runs), Math.max(1, width), "…");

/** One line of a thread or dock, with what a click on it does when it jumps somewhere. */
export interface ThreadLine {
  text: string;
  go?: () => void;
}

/** Context for drawing one row of a thread: whether tool calls/output are in full, the row before it, and how a wake line jumps. */
export interface MessageOptions {
  inFull: InFull;
  previous: MessageRow | undefined;
  jump: (agent: string, threadId: string) => void;
  files?: FileDrawing;
}

export interface FileDrawing {
  picture(file: FileRow, width: number): readonly string[] | undefined;
  open(file: FileRow): void;
}

export interface ImageDrawing {
  lines(image: ImageShown, width: number): readonly string[] | undefined;
  open(image: ImageShown): void;
}

const clicked = (text: string, go: (() => void) | undefined): ThreadLine => (go === undefined ? { text } : { text, go });

function filesLines(paint: Paint, row: Pick<MessageRow, "pictures" | "files">, width: number, drawing: FileDrawing | undefined): ThreadLine[] {
  const lines: ThreadLine[] = [];
  const line = (mark: string, file: FileRow): string => oneOf(paint, [[`${mark} `, "ink3"], [file.name, "ink"], [`  ${file.size}`, "ink3"]], width);
  let drew = false;
  for (const file of row.pictures) {
    const go = drawing === undefined ? undefined : () => drawing.open(file);
    const drawn = drawing?.picture(file, width);
    if (drawn === undefined) lines.push(clicked(line(PICTURE_MARK, file), go));
    else lines.push(...(drew ? [{ text: "" }] : []), ...drawn.map((text) => clicked(text, go)));
    drew = drawn !== undefined;
  }
  for (const file of row.files) lines.push(clicked(line(FILE_MARK, file), drawing === undefined ? undefined : () => drawing.open(file)));
  return lines;
}

/** What a message says, at a width: that it was deleted, a command as it was written, an agent's Markdown, or a person's words as typed. */
function saidLines(paint: Paint, prose: Prose, row: MessageRow, width: number): readonly string[] {
  if (row.deleted) return wrap(paint, row.text, width, "ink3");
  if (row.command) return wrap(paint, row.text, width, role("code"));
  if (row.agent) return prose.lines(paint, row.text, width, row.mentions);
  return wrap(paint, mentionRuns(row.text, row.mentions, "ink"), width);
}

/**
 * The line left by what woke an agent without a message: a trigger that fired,
 * a background command that ended or checked in, or a watched agent that
 * settled. With tool calls in full, what a trigger or process brought stands
 * under it behind a bar.
 */
function wakeLines(
  paint: Paint,
  row: MessageRow,
  wake: WakeRow,
  width: number,
  inFull: InFull,
  jump: (agent: string, threadId: string) => void,
): ThreadLine[] {
  switch (wake.kind) {
    case "answer": {
      const markTone: Tone = wake.stopped ? role("bad") : "ink3";
      const head: Run[] = [
        [wake.stopped ? "! " : "✓ ", markTone],
        [wake.fromName, { tone: wake.fromLook.pigment, bold: true }],
        [` ${wake.how}`, markTone],
        [`  ${row.when} · `, "ink3"],
        [wake.title, { tone: "ink2", underline: true }],
      ];
      return [{ text: oneOf(paint, head, width), go: () => jump(wake.agent, wake.threadId) }];
    }
    case "trigger": {
      const head: Run[] = [["◷ ", "ink3"], [wake.label, { tone: role("busy"), bold: true }], [` ${FIRED}  ${row.when}`, "ink3"]];
      const lines: ThreadLine[] = [{ text: oneOf(paint, head, width) }];
      if (inFull.toolCalls && wake.brought !== "") {
        const bar = paint.text("▏ ", "line2");
        for (const line of wrap(paint, wake.brought, Math.max(1, width - 4), "ink3")) lines.push({ text: `  ${bar}${line}` });
      }
      return lines;
    }
    case "process": {
      const left: Run[] = [["$ ", "ink3"], [wake.command, role("code")]];
      const right: Run[] = [[wake.how, wake.failed ? role("bad") : "ink3"], [`  ${row.when}`, "ink3"]];
      const lines: ThreadLine[] = [{ text: spread(paint, left, right, width + 1) }];
      if (inFull.toolCalls && wake.brought !== "") {
        const bar = paint.text("▏ ", "line2");
        for (const line of wrap(paint, wake.brought, Math.max(1, width - 4), "ink3")) lines.push({ text: `  ${bar}${line}` });
      }
      return lines;
    }
  }
}

/**
 * A message or wake line of the thread as it now stands, after a blank line
 * (consecutive wake lines stack without one, unless the first that was new),
 * and after a line of its own where it is the first that was new: who said it
 * and when, marked if it was edited, what they said or that it was deleted,
 * the emoji on it, and what came of it where that is worth saying, a failure
 * apart. An agent's words are Markdown, in its pigment's name; a person's are
 * drawn as typed. Each `@name` of an agent is in that agent's pigment.
 */
export function messageLines(paint: Paint, prose: Prose, row: MessageRow, width: number, options: MessageOptions): ThreadLine[] {
  const inner = Math.max(1, width - 2);
  const mark = `┈┈┈ ${NEW_SINCE_SHORT} `;
  const fresh: ThreadLine[] = row.firstNew
    ? [{ text: "" }, { text: paint.text(`${mark}${"┈".repeat(Math.max(0, width - visibleWidth(mark)))}`, role("fresh")) }]
    : [];
  const stacked = row.kind === "wake" && options.previous?.kind === "wake" && !row.firstNew;
  const gap: ThreadLine[] = stacked ? [] : [{ text: "" }];
  const receipts = (): ThreadLine[] => {
    const out: ThreadLine[] = [];
    for (const { words, failed } of row.receipts) {
      out.push(...indent(failed ? wrap(paint, `✗ ${words}`, inner, role("bad")) : wrap(paint, `· ${words}`, inner, "ink3"), 2).map((text) => ({ text })));
    }
    return out;
  };
  if (row.kind === "wake" && row.wake !== undefined) {
    return [...fresh, ...gap, ...wakeLines(paint, row, row.wake, width, options.inFull, options.jump), ...receipts()];
  }
  const who: Style = { tone: row.agent && row.look !== undefined ? row.look.pigment : "ink", bold: true };
  const head: Run[] = [[row.who, who], [`  ${row.when}`, "ink3"]];
  if (row.edited !== undefined) head.push([`  ${row.edited}`, "ink3"]);
  const lines: ThreadLine[] = [
    ...fresh,
    ...gap,
    { text: oneOf(paint, head, width) },
    ...indent(row.text === "" && !row.deleted ? [] : saidLines(paint, prose, row, inner), 2).map((text) => ({ text })),
    ...(row.deleted ? [] : filesLines(paint, row, inner, options.files).map((line) => ({ ...line, text: `  ${line.text}` }))),
  ];
  if (row.reactions.length > 0) lines.push(...indent(wrap(paint, reactionsLine(row.reactions), inner, "ink3"), 2).map((text) => ({ text })));
  lines.push(...receipts());
  return lines;
}

/** What is left out of the start of something, on a line of its own. */
const earlierLine = (paint: Paint, earlier: string | undefined): string[] => (earlier === undefined ? [] : [paint.text(`… ${earlier}`, "ink3")]);

function shownLines(paint: Paint, step: Extract<Step, { kind: "shown" }>, width: number, images: ImageDrawing | undefined): ThreadLine[] {
  const bar = paint.text("▏ ", "line2");
  const lines: ThreadLine[] = [paint.text(`${step.label} ${step.when}`, "ink3"), ...indent(earlierLine(paint, step.earlier), 2)].map((text) => ({ text }));
  if (step.text !== "") lines.push(...wrap(paint, step.text, width - 2, "ink2").map((line) => ({ text: `${bar}${line}` })));
  for (const image of step.images) {
    const shown = image.omitted === undefined && image.at !== null && images !== undefined;
    const go = shown ? () => images.open(image) : undefined;
    const drawn = shown ? images.lines(image, width - 2) : undefined;
    if (drawn === undefined) lines.push(clicked(`${bar}${paint.text(image.omitted ?? image.words, "ink3")}`, go));
    else lines.push(...drawn.map((text) => clicked(`${bar}${text}`, go)));
  }
  return lines;
}

function textLines(
  paint: Paint,
  prose: Prose,
  step: Extract<Step, { kind: "text" }>,
  width: number,
  files: FileDrawing | undefined,
): ThreadLine[] {
  const lines: ThreadLine[] = earlierLine(paint, step.earlier).map((text) => ({ text }));
  if (step.text !== "") lines.push(...prose.lines(paint, step.text, width).map((text) => ({ text })));
  lines.push(...filesLines(paint, step, width, files));
  if (step.note !== undefined) lines.push({ text: paint.text(`(${step.note})`, "ink3") });
  return lines;
}

/**
 * One step: what the agent thought, wrote or did, or in a session watched what
 * it was shown or where it was reset. Thinking and a tool call take one line
 * each while brief, and as many as they need in full.
 */
export function stepLines(paint: Paint, prose: Prose, step: Step, width: number, inFull: InFull): string[] {
  switch (step.kind) {
    case "shown":
      return shownLines(paint, step, width, undefined).map((line) => line.text);
    case "marker":
      return [oneOf(paint, [[`-- ${step.text} --`, "ink3"]], width)];
    case "thinking": {
      const style: Style = { tone: "ink3", italic: true };
      const said = `${step.label}: ${step.text}`;
      const lines = earlierLine(paint, step.earlier);
      return [...lines, ...(inFull.thinking ? wrap(paint, said, width, style) : [oneOf(paint, [[said.replace(/\s*\n\s*/g, " "), style]], width)])];
    }
    case "text":
      return textLines(paint, prose, step, width, undefined).map((line) => line.text);
    case "tool": {
      // A call shown whole may take many lines, so it goes under the line that says how the call stands.
      const [mark, tone] = MARKS[step.state];
      const head: Run[] = [[`${mark} ${step.status}`, tone], ["  ", "ink"], [step.name, { tone: "ink", bold: true }]];
      if (step.background) head.push([" background", role("busy")]);
      if (!step.whole && step.call !== "") head.push([` ${step.call}`, "ink3"]);
      const lines = step.whole ? wrap(paint, paint.runs(head), width, "ink") : [oneOf(paint, head, width)];
      if (step.whole && step.call !== "") lines.push(...indent(wrap(paint, step.call, width - 2, "ink2"), 2));
      lines.push(...indent(earlierLine(paint, step.earlier), 2));
      for (const output of step.output) {
        lines.push(...indent(step.whole ? wrap(paint, output, width - 2, "ink3") : [oneOf(paint, [[output, "ink3"]], width - 2)], 2));
      }
      for (const image of step.images) lines.push(...indent([paint.text(image.omitted ?? image.words, "ink3")], 2));
      for (const note of step.notes) lines.push(...indent(wrap(paint, `· ${note}`, width - 2, "ink3"), 2));
      return lines;
    }
  }
}

/** What stands apart from the steps around it in a session watched: what it was shown, where it was reset, and what it wrote. */
const apart = (step: Step | undefined): boolean => step !== undefined && (step.kind === "shown" || step.kind === "marker" || step.kind === "text");

/** A session watched, oldest first, with a blank line around what stands apart, so that a turn reads as one run. */
export function sessionLines(
  paint: Paint,
  prose: Prose,
  steps: readonly Step[],
  width: number,
  inFull: InFull,
  images?: ImageDrawing,
  files?: FileDrawing,
): ThreadLine[] {
  const lines: ThreadLine[] = [];
  steps.forEach((step, index) => {
    if (index === 0 || apart(step) || apart(steps[index - 1])) lines.push({ text: "" });
    if (step.kind === "shown") lines.push(...shownLines(paint, step, width, images));
    else if (step.kind === "text") lines.push(...textLines(paint, prose, step, width, files));
    else lines.push(...stepLines(paint, prose, step, width, inFull).map((text) => ({ text })));
  });
  return lines;
}

/**
 * The work going on behind a thread, apart from what was said: a bar down its
 * side, and beside its first line the keys that show it in full. Each agent
 * that works gets its name and what it is doing where it needs a name, in a room or beside others, and
 * where several work, only its latest step until tool calls are in full.
 */
export function workLines(paint: Paint, prose: Prose, works: readonly AgentWork[], named: boolean, width: number, inFull: InFull): string[] {
  if (works.length === 0) return [];
  const bar = paint.text("▎ ", role("busy", true));
  const pad = named ? 2 : 0;
  const keys = hintRuns(inFullHints(inFull));
  const lines = [""];
  works.forEach((each, index) => {
    const head: Run[] = named ? [[each.name, { tone: each.look.pigment, bold: true }], [` · ${each.doing}`, role("busy")]] : [];
    // Where the agent's name, what it is doing and the keys don't fit on one line, the keys go on a line of their own.
    const beside = index === 0 && runsWidth(head) + runsWidth(keys) + 2 <= width - 2;
    if (index === 0) lines.push(`${bar}${spread(paint, beside ? head : [], keys, width - 2)}`);
    if (named && !beside) lines.push(`${bar}${oneOf(paint, head, width - 2)}`);
    const steps = works.length > 1 && !inFull.toolCalls ? each.work.steps.slice(-1) : each.work.steps;
    const body = [
      ...(each.stale ? [paint.text(OUT_OF_DATE_MARK, role("caution"))] : []),
      ...(works.length > 1 && !inFull.toolCalls ? [] : earlierLine(paint, each.work.earlier)),
      ...steps.flatMap((step) => stepLines(paint, prose, step, width - 2 - pad, inFull)),
    ];
    lines.push(...body.map((line) => `${bar}${" ".repeat(pad)}${line}`));
  });
  return lines;
}
