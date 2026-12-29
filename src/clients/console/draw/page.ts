import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { halves } from "../../look/index.ts";
import { type Fact, LABELS } from "../../view/index.ts";
import { cutRuns, role, type Run, runsWidth } from "./paint.ts";
import { hint, lamp, type Line, marking, spread } from "./rows.ts";
import { type Frame, onceTargetKey, type PageTarget, processTargetKey, triggerTargetKey } from "./screen.ts";
import { wrap } from "./steps.ts";
import { NEW_THREAD, sourceHint } from "./words.ts";

/** A line of the page: a line of a pane, with the bar that marks a chosen row, which stands in the margin before it. */
export interface PageLine extends Line {
  bar?: Run;
}

/** How wide the page has to be for the agent's sigil to stand beside its facts. */
const SIGIL_AT = 62;

/** Column width reserved for the sigil and trailing gap. */
const ART = 15;

/**
 * The head of an agent's page where a thread's would be: its name in its
 * pigment, and Ctrl+N where a thread can be started; for a file or a folder
 * of its home, whose home and where in it, with where Tab turns it, then what
 * it holds or how big it is. A rule under either.
 */
export function pageHead(frame: Frame, width: number): string[] {
  const { paint, levels } = frame;
  const { page, doc, list } = levels;
  if (doc !== undefined) {
    const name: Run = [doc.name, doc.running ? { tone: doc.look.pigment, bold: true } : { tone: "ink3", bold: true }];
    const turn = turnsOver(frame) ? hint(sourceHint(frame.home.file?.source === true)) : [];
    const said = cutRuns([[" ", "ink"], name, [" · ", "ink3"], [doc.path, "ink"]], Math.max(0, width - (turn.length > 0 ? runsWidth(turn) + 2 : 1)));
    return [spread(paint, said, turn, width), spread(paint, [[" ", "ink"], [doc.sub, "ink3"]], [], width), paint.text("─".repeat(width), "line")];
  }
  if (page === undefined) return [];
  const name: Run = [page.name, page.off ? { tone: "ink3", bold: true } : { tone: page.look.pigment, bold: true }];
  return [spread(paint, [[" ", "ink"], name], list?.startable === true ? hint(NEW_THREAD) : [], width), paint.text("─".repeat(width), "line")];
}

/** Whether Tab turns what is open over to its source: a note, an SVG, or the notes on the page of `context/`. */
export const turnsOver = ({ levels: { doc } }: Pick<Frame, "levels">): boolean =>
  doc?.context !== undefined ? doc.context.files.length > 0 : doc?.shown?.kind === "markdown" || doc?.shown?.kind === "svg";

/** A line under a part of the page: its label, and a dotted rule to `width`. */
const rule = (frame: Frame, text: string, width: number): Line => ({
  text: spread(frame.paint, [[text, "ink3"], [` ${"┈".repeat(Math.max(0, width - visibleWidth(text) - 1))}`, "line2"]], [], width + 1),
});

/**
 * Render an agent's page as lines up to `width` cells wide: the sigil
 * alongside status facts when wide enough, then running processes and (for
 * agents that support them) standing and one-shot triggers. Clicking a
 * selectable row performs the same action as pressing →.
 */
export function pageLines(frame: Frame, width: number, open: (target: PageTarget) => void): PageLine[] {
  const { paint, levels } = frame;
  const page = levels.page;
  if (page === undefined) return [];
  const art = width >= SIGIL_AT ? halves(page.look.sigil) : [];
  const label = Math.max(...page.facts.map((fact) => visibleWidth(fact.label))) + 2;
  const facts = page.facts.flatMap((fact) => factRuns(frame, fact, label, width - label - (art.length === 0 ? 0 : ART)));
  const lines: PageLine[] = [{ text: "" }];
  for (let at = 0; at < Math.max(art.length, facts.length); at += 1) {
    const sigil: Run[] = art.length === 0 ? [] : [[(art[at] ?? "").padEnd(ART - 3), "press"], ["   ", "ink"]];
    lines.push({ text: spread(paint, [...sigil, ...(facts[at] ?? [])], [], width + 1) });
  }
  lines.push({ text: "" });
  if (page.note !== undefined) {
    for (const line of wrap(frame.paint, [[page.note, role("caution")]], width)) lines.push({ text: line });
    return lines;
  }

  const focus = frame.front === "item";
  const bar: Run = ["▏ ", "line2"];
  const leads = (text: string, go: () => void): PageLine => ({
    text: spread(paint, [["→ ", "ink3"], [text, "ink2"]], [], width + 1),
    go,
  });

  if (page.processes.length > 0) {
    lines.push(rule(frame, LABELS.processes, width));
    for (const proc of page.processes) {
      const key = processTargetKey(proc.id);
      const target: PageTarget = { key, kind: "process", agent: proc.agent, threadId: proc.threadId };
      const go = (): void => open(target);
      const { on, start } = marking({ focus, chosen: frame.chosen.page === key, open: false });
      lines.push({
        text: spread(paint, [["$ ", "ink3"], [proc.command, "ink"]], [[`running ${proc.since}`, "ink3"]], width + 1),
        on,
        bar: start[0],
        go,
        key,
      });
      if (frame.inFull.toolCalls && proc.output !== undefined) {
        if (Array.isArray(proc.output)) {
          for (const line of proc.output.slice(-4)) lines.push({ text: spread(paint, [bar, [line, "ink3"]], [], width + 1) });
        } else {
          for (const line of wrap(frame.paint, [[proc.output.note, role("caution")]], Math.max(1, width - 2))) {
            lines.push({ text: `${paint.runs([bar])}${line}` });
          }
        }
      }
      lines.push(leads(`${proc.threadLabel} · ${proc.id}`, go));
    }
    lines.push({ text: "" });
  }
  if (!page.triggerable) return lines;

  lines.push(rule(frame, LABELS.triggers, width));
  if (page.triggers?.length === 0 && page.once.length === 0) {
    for (const line of wrap(frame.paint, [[page.noTriggers, "ink3"]], width)) lines.push({ text: line });
    lines.push({ text: "" });
  }
  for (const card of page.triggers ?? []) {
    const key = triggerTargetKey(card.name);
    const target: PageTarget = { key, kind: "trigger", agent: card.agent, target: card.target };
    const go = (): void => open(target);
    const { on, start } = marking({ focus, chosen: frame.chosen.page === key, open: false });
    const title: Run[] = card.on ? [[card.path, { tone: "ink", bold: true }]] : [[card.path, { tone: "ink3", bold: true }], [" (off)", "ink3"]];
    lines.push({ text: spread(paint, title, [[card.when, "ink3"]], width + 1), on, bar: start[0], go, key });
    const { file } = card;
    if (file !== undefined && "note" in file) {
      for (const line of wrap(frame.paint, [[file.note, role("caution")]], Math.max(1, width - 2))) lines.push({ text: `${paint.runs([bar])}${line}` });
    } else if (file !== undefined) {
      for (const line of file.front ?? []) lines.push({ text: spread(paint, [bar, [line, "ink3"]], [], width + 1) });
      if (file.body !== "") for (const line of wrap(frame.paint, [[file.body, "ink2"]], Math.max(1, width - 2))) lines.push({ text: `${paint.runs([bar])}${line}` });
    }
    lines.push(leads(card.target.kind === "thread" ? card.target.label : card.target.path, go), { text: "" });
  }
  if (page.once.length > 0) {
    lines.push({ text: paint.text("once", { tone: "ink", bold: true }) });
    for (const card of page.once) {
      const key = onceTargetKey(card.id);
      const target: PageTarget = { key, kind: "once", agent: card.agent, threadId: card.threadId };
      const go = (): void => open(target);
      const { on, start } = marking({ focus, chosen: frame.chosen.page === key, open: false });
      const when = card.when.length < 13 ? card.when.padEnd(14) : `${card.when}  `;
      lines.push({
        text: spread(paint, [[when, "ink3"], [card.prompt, "ink2"], [` · ${card.threadLabel}`, "ink3"]], [], width + 1),
        on,
        bar: start[0],
        go,
        key,
      });
    }
    lines.push({ text: "" });
  }

  return lines;
}

/** Format a fact row with a `label`-wide label column, wrapped value, and optional subtitle up to `room` cells wide. */
function factRuns(frame: Frame, fact: Fact, label: number, room: number): Run[][] {
  const lines = (text: string): string[] => wrapTextWithAnsi(text, Math.max(1, room));
  const [first = "", ...more] = lines(fact.value);
  const value: Run[] = fact.working ? [[first, role("busy")], ["  ", "ink"], ["▪", lamp(frame.tick)]] : [[first, "ink"]];
  const pad: Run = [" ".repeat(label), "ink"];
  return [
    [[fact.label.padEnd(label), "ink3"], ...value],
    ...more.map((line): Run[] => [pad, [line, fact.working ? role("busy") : "ink"]]),
    ...(fact.sub === undefined ? [] : lines(fact.sub).map((line): Run[] => [pad, [line, "ink3"]])),
  ];
}
