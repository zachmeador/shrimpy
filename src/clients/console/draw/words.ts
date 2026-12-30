import { type InFull, thinkingShown, toolCallsShown } from "../../view/index.ts";

/*
 * Terminal client key hints, help modal, and update prompt. Shared copy lives
 * in src/clients/view/words.ts.
 */

/** How the console refers to itself in version-mismatch banners. */
export const SELF = "this console";

/** A key and its short label. */
export type Hint = readonly [key: string, does: string];

export interface KeysHere {
  send: boolean;
  choose: boolean;
  /** The chosen row is open in place, so → shuts it. */
  opened: boolean;
  back: boolean;
  typed: boolean;
  first: boolean;
  update: boolean;
  section: boolean;
  clear: boolean;
  latest: boolean;
}

export function keyHints(here: KeysHere): Hint[] {
  const hints: Hint[] = [];
  if (here.update) hints.push(UPDATE_KEY);
  if (here.send) hints.push(["enter", "send"], ["/", "commands"]);
  if (here.choose) hints.push(["↑↓", "select"], ["→", here.opened ? "collapse" : "open"]);
  if (here.latest) hints.push(LATEST_KEY);
  if (here.section) hints.push(["tab", "collapse"]);
  if (here.clear) hints.push(["esc", "clear"]);
  else if (here.back) hints.push([here.typed ? "esc" : "←", "back"]);
  hints.push(["ctrl+g", "keys"]);
  if (here.first) hints.push(["ctrl+d", "quit"]);
  return hints;
}

const UPDATE_KEY: Hint = ["enter", "update"];

export const updateOffer = (version: string): [before: string, key: string, after: string] => [
  "Press ",
  UPDATE_KEY[0],
  ` to update to Shrimpy ${version}.`,
];

export const CLOSE_KEYS: Hint = ["esc", "close"];

export const KEYS_TITLE = "keys";

export const ALL_KEYS: readonly (readonly [group: string, keys: readonly Hint[]])[] = [
  [
    "navigation",
    [
      ["↑ ↓", "select"],
      ["→", "open"],
      ["← esc", "go back"],
      ["tab", "switch tab or view, collapse section"],
      ["ctrl+n", "new thread"],
    ],
  ],
  [
    "thread",
    [
      ["enter", "send"],
      ["←", "move left, or go back"],
      ["esc", "go back"],
      ["/", "commands"],
      ["ctrl+v", "paste or attach from clipboard"],
      ["ctrl+o", "toggle full tool output"],
      ["ctrl+t", "toggle full thinking"],
      ["ctrl+l", "show latest messages"],
      ["pgup pgdn", "scroll"],
      ["ctrl+shift+f", "search thread"],
    ],
  ],
  [
    "window",
    [
      ["ctrl+\\", "toggle sidebar"],
      ["ctrl+g", "toggle keys"],
      ["ctrl+c", "clear input (twice to quit)"],
      ["ctrl+d", "quit"],
    ],
  ],
];

export const QUIT_AGAIN = "Press Ctrl+C again to quit.";

export const NEW_THREAD: Hint = ["ctrl+n", "new thread"];
export const NEW: Hint = ["ctrl+n", "new"];

export const TABS_KEY = "tab";

export function turnHint(count: number, at: number): Hint {
  if (at === 0) return ["tab", count > 1 ? "agents' views" : "agent's view"];
  if (at < count) return ["tab", `next view · ${String(at)} of ${String(count)}`];
  return ["tab", "conversation"];
}

export const inFullHints = (inFull: InFull): Hint[] => [
  ["ctrl+o", toolCallsShown(inFull.toolCalls)],
  ["ctrl+t", thinkingShown(inFull.thinking)],
];

export const LATEST = "↓ latest";
export const LATEST_KEY: Hint = ["ctrl+l", "latest"];

export const NEW_THREAD_KEY = "Ctrl+N";

export const SEARCH_DETAIL = "agents and messages";
export const FIND = "find";
export const homeDetail = (agent: string): string => `in ${agent}'s home`;
export const RECENT = "recently changed";
export const SVG_NOT_SHOWN = "SVG files can't be shown in the terminal.";
export const sourceHint = (source: boolean): Hint => ["tab", source ? "preview" : "source"];
