const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const OPENS = /^[ \t]*<think>/;
const CLOSES = /^[ \t]*<\/think>/;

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

function keptLines(text: string): Line[] {
  const lines = linesOf(text);
  for (let open = lines.findIndex(opens); open !== -1; open = lines.findIndex(opens)) {
    const close = lines.findIndex((line, index) => index > open && closes(line));
    if (close === -1) break;
    const closing = lines[close]!;
    const cut = CLOSES.exec(closing.text)?.[0].length ?? 0;
    const rest = closing.text.slice(cut);
    lines.splice(open, close - open + 1, ...(rest.trim() === "" ? [] : [{ text: rest, start: closing.start + cut, end: closing.end, outsideCode: true }]));
  }
  const last = lines.findLastIndex(closes);
  if (last === -1) return lines;
  const closing = lines[last]!;
  const cut = CLOSES.exec(closing.text)?.[0].length ?? 0;
  const after: Line[] = [
    { text: closing.text.slice(cut), start: closing.start + cut, end: closing.end, outsideCode: true },
    ...lines.slice(last + 1),
  ];
  while (after.length > 0 && after[0]!.text.trim() === "") after.shift();
  return after.length > 0 ? after : lines;
}

export function withoutLeakedReasoning(text: string): string {
  return keptLines(text)
    .map((line) => line.text)
    .join("\n");
}

export function partsWithoutLeakedReasoning(parts: readonly string[]): string[] | undefined {
  const joined = parts.join("");
  const kept = keptLines(joined);
  const cleaned = kept.map((line) => line.text).join("\n");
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
