import type { Wool } from "../look/index.ts";
import { saidOnce } from "../view/index.ts";

export type Pane = "rail" | "list" | "thread" | "watch";

/** The color of each pane, by its name in the look. */
export const GROUND_OF = { rail: "ground", list: "list", thread: "pane", watch: "well" } as const satisfies Record<Pane, keyof Wool>;

type Layout = "phone" | "wide-phone" | "tablet" | "desk" | "wide";

export type Lists = "open" | "folded" | "peeking";

export const layoutOf = (width: number): Layout =>
  width < 600 ? "phone" : width < 720 ? "wide-phone" : width < 1100 ? "tablet" : width < 1300 ? "desk" : "wide";

export const onPhone = (layout: Layout): boolean => layout === "phone" || layout === "wide-phone";

export const listsAt = (layout: Layout, lists: Lists): Lists => (onPhone(layout) ? "open" : lists);

interface OnShow {
  panes: Pane[];
  strip: boolean;
}

export function onShow(layout: Layout, at: { level: 1 | 2 | 3; turned: boolean; lists: Lists }): OnShow {
  const { level, turned, lists } = at;
  const beside: Pane[] = turned ? ["watch"] : [];
  const alone: Pane = level === 1 ? "rail" : level === 2 ? "list" : turned ? "watch" : "thread";
  if (layout === "phone" || (layout === "wide-phone" && level === 1)) return { panes: [alone], strip: false };
  if (layout === "wide-phone") return { panes: ["rail", alone], strip: true };
  // With nothing open, the pane beside the agents would be empty, so a tablet gives them the page.
  if (layout === "tablet" && level === 1 && lists === "open") return { panes: ["rail"], strip: false };
  if (lists !== "open") return { panes: ["rail", ...(lists === "peeking" ? ["list" as const] : []), "thread", ...beside], strip: lists === "folded" };
  if (layout === "tablet") return { panes: ["list", turned ? "watch" : "thread"], strip: false };
  return { panes: ["rail", ...(layout === "wide" || !turned ? ["list" as const] : []), "thread", ...beside], strip: false };
}

/** The pane whose color a phone or a browser takes for what it draws beside the page: the one on the right edge, or the thread's at a desk. */
export const edgeOf = (layout: Layout, shown: OnShow): Pane => (layout === "desk" || layout === "wide" ? "thread" : (shown.panes.at(-1) ?? "thread"));

export function notesOnShow(shown: OnShow, notes: Record<Pane, readonly string[]>): (pane: Pane) => string[] {
  const said = saidOnce(shown.panes.map((pane) => (pane === "rail" && shown.strip ? [] : notes[pane])));
  return (pane) => said[shown.panes.indexOf(pane)] ?? [];
}
