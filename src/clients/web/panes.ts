import { saidOnce } from "../view/index.ts";

type Pane = "rail" | "list" | "thread" | "watch";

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
  if (lists !== "open") return { panes: ["rail", ...(lists === "peeking" ? ["list" as const] : []), "thread", ...beside], strip: lists === "folded" };
  if (layout === "tablet") return { panes: [level === 1 ? "rail" : "list", turned ? "watch" : "thread"], strip: false };
  return { panes: ["rail", ...(layout === "wide" || !turned ? ["list" as const] : []), "thread", ...beside], strip: false };
}

export function notesOnShow(shown: OnShow, notes: Record<Pane, readonly string[]>): (pane: Pane) => string[] {
  const said = saidOnce(shown.panes.map((pane) => (pane === "rail" && shown.strip ? [] : notes[pane])));
  return (pane) => said[shown.panes.indexOf(pane)] ?? [];
}
