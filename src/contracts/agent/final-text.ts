/** What a turn's final text means for the thread it came from. */
export type Reading = { kind: "silent" } | { kind: "reply"; text: string };

// Whitespace, quotes, backticks and asterisks may wrap `END`, and one period may follow it.
const WRAPPERS = "\\s\"'“”‘’`*";
const AROUND = `[${WRAPPERS}]*`;
const END_LINE = new RegExp(`^${AROUND}END${AROUND}\\.?${AROUND}$`);
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const OPENS = /^[ \t]*<think>/;
const CLOSES = /^[ \t]*<\/think>/;

/** Whether a line is `END`, in the forgiving sense: wrapped in whitespace, quotes, backticks or asterisks, or ending with a period. */
function isEnd(line: string): boolean {
  return END_LINE.test(line);
}

/**
 * Read the final text of a turn. `END`, or nothing, means the agent has nothing
 * to say. Text whose last line is `END` is posted without that line. A reply is
 * posted without the blank lines a model may put before it or the whitespace
 * after it, and is otherwise as written.
 */
export function readFinalText(text: string): Reading {
  const lines = text.split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1]?.trim() === "") lines.pop();
  const last = lines.pop();
  if (last === undefined) return { kind: "silent" };
  if (!isEnd(last)) return { kind: "reply", text: withoutBlankEdges(text) };
  const rest = withoutBlankEdges(lines.join("\n"));
  return rest === "" ? { kind: "silent" } : { kind: "reply", text: rest };
}

/** The text without blank lines in front or whitespace at the end. The first line keeps its indent. */
function withoutBlankEdges(text: string): string {
  return text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
}

interface Line {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly outsideCode: boolean;
}

function linesOf(text: string): Line[] {
  let fence: string | undefined;
  const lines: Line[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    const end = start + line.length;
    const marker = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = undefined;
      lines.push({ text: line, start, end, outsideCode: false });
    } else {
      if (marker !== undefined) fence = marker;
      lines.push({ text: line, start, end, outsideCode: marker === undefined });
    }
    start = end + 1;
  }
  return lines;
}

const opens = (line: Line): boolean => line.outsideCode && OPENS.test(line.text);
const closes = (line: Line): boolean => line.outsideCode && CLOSES.test(line.text);
const blank = (line: Line): boolean => line.text.trim() === "";
const asText = (lines: readonly Line[]): string => lines.map((line) => line.text).join("\n");

function afterTag(closing: Line): Line[] {
  const cut = CLOSES.exec(closing.text)?.[0].length ?? 0;
  const rest = closing.text.slice(cut);
  return rest.trim() === "" ? [] : [{ text: rest, start: closing.start + cut, end: closing.end, outsideCode: true }];
}

function keptLines(text: string, inRoom: boolean): Line[] {
  let lines = linesOf(text);
  for (let open = lines.findIndex(opens); open !== -1; open = lines.findIndex(opens)) {
    const close = lines.findIndex((line, index) => index > open && closes(line));
    if (close === -1) break;
    lines.splice(open, close - open + 1, ...afterTag(lines[close]!));
  }
  for (let last = lines.findLastIndex(closes); last !== -1; last = lines.findLastIndex(closes)) {
    const after = [...afterTag(lines[last]!), ...lines.slice(last + 1)];
    while (after.length > 0 && blank(after[0]!)) after.shift();
    if (readFinalText(asText(after)).kind === "reply") return after;
    const before = lines.slice(0, last);
    const saidEnd = after.length > 0;
    lines = (saidEnd && inRoom) || before.every(blank) ? after : before;
  }
  return lines;
}

export function withoutLeakedReasoning(text: string, inRoom: boolean): string {
  return asText(keptLines(text, inRoom));
}

export function partsWithoutLeakedReasoning(parts: readonly string[], inRoom: boolean): string[] | undefined {
  const joined = parts.join("");
  const kept = keptLines(joined, inRoom);
  const cleaned = asText(kept);
  if (cleaned === joined) return undefined;
  const ranges = kept.map((line, index) => ({ start: line.start, end: index < kept.length - 1 ? line.end + 1 : line.end }));
  const result: string[] = [];
  let offset = 0;
  for (const part of parts) {
    const partEnd = offset + part.length;
    let out = "";
    for (const range of ranges) {
      if (range.end <= offset) continue;
      if (range.start >= partEnd) break;
      out += joined.slice(Math.max(range.start, offset), Math.min(range.end, partEnd));
    }
    result.push(out);
    offset = partEnd;
  }
  return result;
}
