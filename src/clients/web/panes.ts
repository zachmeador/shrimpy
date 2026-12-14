import { saidOnce } from "../view/index.ts";

type Pane = "rail" | "list" | "thread" | "watch";

type Layout = "phone" | "tablet" | "desk" | "wide";

export type Lists = "open" | "folded" | "peeking";

export const layoutOf = (width: number): Layout => (width < 720 ? "phone" : width < 1100 ? "tablet" : width < 1300 ? "desk" : "wide");

export const listsAt = (layout: Layout, lists: Lists): Lists => (layout === "phone" ? "open" : lists);

interface OnShow {
  panes: Pane[];
  strip: boolean;
}

export function onShow(layout: Layout, at: { level: 1 | 2 | 3; turned: boolean; lists: Lists }): OnShow {
  const { level, turned, lists } = at;
  const beside: Pane[] = turned ? ["watch"] : [];
  if (layout === "phone") return { panes: [level === 1 ? "rail" : level === 2 ? "list" : turned ? "watch" : "thread"], strip: false };
  if (lists !== "open") return { panes: ["rail", ...(lists === "peeking" ? ["list" as const] : []), "thread", ...beside], strip: lists === "folded" };
  if (layout === "tablet") return { panes: [level === 1 ? "rail" : "list", turned ? "watch" : "thread"], strip: false };
  return { panes: ["rail", ...(layout === "wide" || !turned ? ["list" as const] : []), "thread", ...beside], strip: false };
}

export function notesOnShow(shown: OnShow, notes: Record<Pane, readonly string[]>): (pane: Pane) => string[] {
  const said = saidOnce(shown.panes.map((pane) => (pane === "rail" && shown.strip ? [] : notes[pane])));
  return (pane) => said[shown.panes.indexOf(pane)] ?? [];
}
