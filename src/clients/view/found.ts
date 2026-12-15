import { plain } from "../../lib/plain/index.ts";
import { parseSearchTerms } from "../../lib/text/index.ts";

export interface Part {
  text: string;
  found: boolean;
}

export const termsOf = (query: string): string[] => parseSearchTerms(query);

export const typedOf = (query: string): string => plain(query).replace(/\n/g, " ");

export function foundIn(text: string, terms: readonly string[]): Part[] {
  const lower = text.toLowerCase();
  const spans: { start: number; end: number }[] = [];
  for (const term of terms) {
    if (term === "") continue;
    for (let at = lower.indexOf(term); at !== -1; at = lower.indexOf(term, at + term.length)) spans.push({ start: at, end: at + term.length });
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const parts: Part[] = [];
  let at = 0;
  for (const { start, end } of spans) {
    if (end <= at) continue;
    const from = Math.max(start, at);
    if (from > at) parts.push({ text: text.slice(at, from), found: false });
    parts.push({ text: text.slice(from, end), found: true });
    at = end;
  }
  if (at < text.length || parts.length === 0) parts.push({ text: text.slice(at), found: false });
  return parts;
}
