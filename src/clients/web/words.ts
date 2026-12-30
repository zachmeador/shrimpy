/*
 * Web client controls, tooltips, key hints, and reload banner. Shared copy
 * lives in src/clients/view/words.ts.
 */

import { oneLine } from "../../lib/plain/index.ts";
import { listed } from "../../lib/text/index.ts";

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
  agents: "Agents",
  mode: "Toggle theme",
  join: "join",
  notify: "Enable notifications",
  reload: "Reload",
  rename: "rename",
  pin: "pin",
  unpin: "unpin",
  mute: "mute",
  unmute: "unmute",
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
  stillQueuedTitle: "Show queued",
  stillProcTitle: "Show output",
  stillWaitTitle: "Show waits",
  waitsFromTitle: "Open source thread",
  attach: "Attach files",
  remove: "Remove",
  save: "Save",
  closePicture: "Close · esc",
  previous: "Previous picture",
  next: "Next picture",
  filterRecent: "Filter by agent",
  all: "all",
  allAgents: "All agents",
  search: "Search",
} as const;

export const RECENT_SHOWN = 12;
export const earlierRow = (count: number): string => `earlier · ${String(count)}`;
export const sectionTitle = (name: string, shut: boolean): string => `${shut ? "Expand" : "Collapse"} ${name}`;
export const onlyLabel = (picked: readonly string[], agents: number): string =>
  `agents: ${picked.length === 0 ? "all" : picked.length < 3 ? listed(picked) : `${String(picked.length)} of ${String(agents)}`}`;
export const noRecent = (picked: readonly string[]): string => (picked.length === 0 ? "No threads yet." : `No threads with ${listed(picked)}.`);

export const openPicture = (name: string): string => `Open ${oneLine(name)}`;
export const saveFile = (name: string): string => `Save ${oneLine(name)}`;
export const removeFile = (name: string): string => `Remove ${oneLine(name)}`;

export const switchTriggerTitle = (on: boolean): string => (on ? "Disable trigger" : "Enable trigger");
export const answerTitle = (who: string): string => `Open thread with ${who}`;
export const waitThreadTitle = (by: string, on: string): string => `Open ${by}'s thread with ${on}`;
export const stopWaitingTitle = (on: string): string => `Stop waiting on ${on}`;

export const pageOf = (agent: string): string => `Open ${agent}'s page`;

export const backFrom = (to: "threads" | "page" | "files", agent: string): string => (to === "threads" ? `Back to ${agent}` : `Back to ${agent}'s ${to}`);
export const backTo = (name: string): string => `Back to ${oneLine(name)}`;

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

export const PICK_RESULT = "Select a result.";

export const newThreadAbout = (folder: boolean): string =>
  `New thread about this ${folder ? "folder" : "file"} · ctrl+n`;
export const openFolderPage = (name: string): string =>
  `Open ${oneLine(name)}/`;
export const toggleFolderTitle = (name: string, open: boolean): string =>
  `${open ? "Collapse" : "Expand"} ${oneLine(name)}/`;
