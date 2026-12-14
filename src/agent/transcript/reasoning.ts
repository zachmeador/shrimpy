const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const OPENS = /^[ \t]*<think>/;
const CLOSES = /^[ \t]*<\/think>/;

interface Line {
  readonly text: string;
  readonly outsideCode: boolean;
}

function linesOf(text: string): Line[] {
  let fence: string | undefined;
  return text.split("\n").map((line) => {
    const marker = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = undefined;
      return { text: line, outsideCode: false };
    }
    if (marker !== undefined) fence = marker;
    return { text: line, outsideCode: marker === undefined };
  });
}

const opens = (line: Line): boolean => line.outsideCode && OPENS.test(line.text);
const closes = (line: Line): boolean => line.outsideCode && CLOSES.test(line.text);
const afterTag = (line: Line): string => line.text.replace(CLOSES, "");

export function withoutLeakedReasoning(text: string): string {
  const lines = linesOf(text);
  for (let open = lines.findIndex(opens); open !== -1; open = lines.findIndex(opens)) {
    const close = lines.findIndex((line, index) => index > open && closes(line));
    if (close === -1) break;
    const rest = afterTag(lines[close]!);
    lines.splice(open, close - open + 1, ...(rest.trim() === "" ? [] : [{ text: rest, outsideCode: true }]));
  }
  const last = lines.findLastIndex(closes);
  const after = last === -1 ? [] : [afterTag(lines[last]!), ...lines.slice(last + 1).map((line) => line.text)];
  while (after.length > 0 && after[0]!.trim() === "") after.shift();
  return (after.length > 0 ? after : lines.map((line) => line.text)).join("\n");
}
