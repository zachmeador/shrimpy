import { decodePrintableKey, matchesKey, renderFakeCursor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { plain } from "../../../lib/plain/index.ts";
import type { Paint } from "./paint.ts";
import { FIND } from "./words.ts";

export interface Field {
  text: string;
  at: number;
}

export const PASTE_START = "\u001b[200~";
export const PASTE_END = "\u001b[201~";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const partsOf = (text: string): string[] => Array.from(graphemes.segment(text), (each) => each.segment);

const cleaned = (text: string): string => plain(text).replace(/\s*\n\s*/g, " ").replace(/\//g, "");

export function keyInField(field: Field, data: string): Field | "start" | "end" | undefined {
  const parts = partsOf(field.text);
  const at = Math.max(0, Math.min(field.at, parts.length));
  if (matchesKey(data, "left")) return at === 0 ? "start" : { text: field.text, at: at - 1 };
  if (matchesKey(data, "right")) return at === parts.length ? "end" : { text: field.text, at: at + 1 };
  if (matchesKey(data, "backspace")) return at === 0 ? { text: field.text, at } : { text: [...parts.slice(0, at - 1), ...parts.slice(at)].join(""), at: at - 1 };
  const pasted = data.startsWith(PASTE_START) && data.endsWith(PASTE_END) ? data.slice(PASTE_START.length, -PASTE_END.length) : undefined;
  const typed = cleaned(pasted ?? decodePrintableKey(data) ?? data);
  if (typed === "") return undefined;
  const before = `${parts.slice(0, at).join("")}${typed}`;
  return { text: `${before}${parts.slice(at).join("")}`, at: partsOf(before).length };
}

export const fieldOf = (text: string): Field => ({ text, at: partsOf(text).length });

export function fieldLine(paint: Paint, field: Field, width: number, focus: boolean, placeholder: string): string {
  const lead = paint.text(` ${FIND} `, "ink3");
  const room = Math.max(1, width - visibleWidth(` ${FIND} `) - 1);
  const parts = partsOf(field.text);
  const at = Math.max(0, Math.min(field.at, parts.length));
  if (parts.length === 0) {
    const where = paint.text(truncateToWidth(placeholder, Math.max(0, room - 2), "…"), "line2");
    return focus ? `${lead}${renderFakeCursor(" ")} ${where}` : `${lead}${where}`;
  }
  const cells = [...parts.map((part) => visibleWidth(part)), 1];
  let from = at;
  let used = Math.min(room, cells[at] ?? 1);
  while (from > 0 && used + (cells[from - 1] ?? 0) <= room) {
    from -= 1;
    used += cells[from] ?? 0;
  }
  let to = at + 1;
  while (to < parts.length && used + (cells[to] ?? 0) <= room) {
    used += cells[to] ?? 0;
    to += 1;
  }
  const before = paint.text(parts.slice(from, at).join(""), "ink");
  const after = paint.text(parts.slice(at + 1, to).join(""), "ink");
  const under = parts[at] ?? " ";
  if (focus) return `${lead}${before}${renderFakeCursor(under)}${after}`;
  return `${lead}${before}${at < parts.length ? paint.text(under, "ink") : ""}${after}`;
}
