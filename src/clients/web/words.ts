/*
 * Web client controls, tooltips, key hints, and reload banner. Shared copy
 * lives in src/clients/view/words.ts.
 */

import { oneLine } from "../../lib/plain/index.ts";

/** How the web client refers to itself in version-mismatch banners. */
export const SELF = "this page";

export const CONTROLS = {
  back: "Back",
  backToAgents: "Back to agents",
  backToConversation: "Back to thread",
  agentsView: "agent's view",
  closeView: "Close agent's view",
  whoseView: "Select agent view",
  send: "Send",
  commands: "Commands",
  mode: "Toggle theme",
  join: "join",
  notify: "Enable notifications",
  reload: "Reload",
  rename: "rename",
  archive: "archive",
  unarchive: "unarchive",
  threadMenu: "Thread options",
  threadName: "Thread name",
  kill: "kill",
  stop: "stop",
  stopWaiting: "stop waiting",
  cancel: "cancel",
  pause: "pause",
  resume: "resume",
  runNow: "run now",
  on: "on",
  off: "off",
  output: "output",
  hideOutput: "hide output",
  background: "background",
  once: "once",
  openThread: "Open thread",
  openNote: "Open file",
  stopTurn: "Stop turn",
  stillGoing: "Active in thread",
  stillProcTitle: "Show output",
  stillWaitTitle: "Show waits",
  waitsFromTitle: "Open source thread",
  attach: "Attach files",
  remove: "Remove",
  save: "Save",
  closePicture: "Close · esc",
} as const;

export const openPicture = (name: string): string => `Open ${oneLine(name)}`;
export const saveFile = (name: string): string => `Save ${oneLine(name)}`;
export const removeFile = (name: string): string => `Remove ${oneLine(name)}`;

export const switchTriggerTitle = (on: boolean): string => (on ? "Disable trigger" : "Enable trigger");
export const answerTitle = (who: string): string => `Open thread with ${who}`;
export const waitThreadTitle = (by: string, on: string): string => `Open ${by}'s thread with ${on}`;
export const stopWaitingTitle = (on: string): string => `Stop waiting on ${on}`;

export const pageOf = (agent: string): string => `Open ${agent}'s page`;

export const backFrom = (to: "threads" | "page", agent: string): string => (to === "threads" ? `Back to ${agent}` : `Back to ${agent}'s page`);

export const THREAD_MENU = "Thread options";

export const pageOutOfDate = (gateway: string): string => `Update available (${oneLine(gateway)}).`;

interface Can {
  newThread: boolean;
  turnOver: boolean;
}

export function keyHints(can: Can): { key: string; does: string }[] {
  return [
    { key: "enter", does: "send" },
    { key: "/", does: "commands" },
    ...(can.newThread ? [{ key: "ctrl+n", does: "new thread" }] : []),
    ...(can.turnOver ? [{ key: "ctrl+.", does: CONTROLS.agentsView }] : []),
    { key: "esc", does: "back" },
  ];
}

export const NEW_THREAD = "New thread · ctrl+n";
export const TURN_OVER = "Agent's view · ctrl+.";
export const FOLD = "Hide sidebar · ctrl+\\";
export const UNFOLD = "Show sidebar · ctrl+\\";

export const NEW_THREAD_KEY = "Ctrl+N";
