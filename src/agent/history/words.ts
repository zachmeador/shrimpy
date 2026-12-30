export const HISTORY_DESCRIPTION =
  "Search and read past conversation history, including pre-compaction session entries (messages, tool calls, and tool outputs) and chat history across rooms and DMs. " +
  'Use action: "search" with `query` (space-separated terms all required; wrap phrases in double quotes). ' +
  'Omit `in` and `all` to search this thread, pass `all: true` to search all readable channels and your own sessions, or pass `in` ("th_...", "#room", "#room/<thread>", "@name", or "@name/<thread>") to narrow. ' +
  'Use action: "read" with a `ref` from search (e.g. "e87", "th_...#e14", or "th_...#m418") to read that entry with shortened entries around it, `before` to step further back, or neither to inspect entries right before the latest compaction in this thread.';

export const HISTORY_ACTION =
  'What to do: search history by text, or read entries/messages around a hit or before compaction. Defaults to "search" when `query` is given, otherwise "read".';
export const HISTORY_QUERY = 'For action: search — terms to match (case-insensitive; use "quotes" for an exact phrase).';
export const HISTORY_IN = 'Optional place: "th_...", "@name", "@name/<thread>", "#room", or "#room/<thread>". Omit for this thread.';
export const HISTORY_ALL = "For action: search — true to search all readable channels and your own sessions (cannot combine with `in`).";
export const HISTORY_REF =
  'For action: read — hit reference from search ("e87", "th_...#e14", or "th_...#m418") to read it and its surrounding context, or a thread ID ("th_...") to read that thread. "e87+5200" shows e87 from character 5200.';
export const HISTORY_BEFORE =
  'For action: read — step backward before an entry ("e71", "th_...#e71") or message ("th_...#m418"). With `ref` too, a bare "e71" is in that ref\'s thread. ' +
  "For action: search — show only matches older than this entry (from your sessions) or message (from chat).";
export const HISTORY_SEARCH_BEFORE =
  'Show only matches older than this entry ("e71" in this thread or "th_...#e71", from your sessions) or message ("th_...#m418", from chat).';
export const historyLimit = (search: number, read: number): string =>
  `Max hits per source for search (default ${search}) or entries/messages for read (default ${read}).`;

export const NO_QUERY = "Give `query` to search history.";
export const queryTooLong = (most: number): string => `Search query holds at most ${String(most)} characters.`;
export const tooManyTerms = (most: number): string => `Search query takes at most ${String(most)} terms.`;
export const ALL_OR_IN = "Pass either `all: true` or `in`, not both.";

export const LOCAL_ONLY = "Chat is not reachable right now; showing local session history only.";
export const searchRefused = (why: string): string => `Chat refused the search: ${why}`;
export const searchRefusedLocalOnly = (why: string): string => `Chat search was refused (${why}); showing local session history only.`;
export const LOST_DURING_SEARCH = "Chat was lost during search; showing local session history only.";

const beforeRef = (ref: string | undefined): string => (ref === undefined ? "" : ` before ${ref}`);

export function noMatches(query: string, label: string, before: string | undefined, chatNote: string | undefined): string {
  const note = chatNote === undefined ? "" : ` (${chatNote})`;
  return `No matches for "${query}" in ${label}${beforeRef(before)}.${note}`;
}

export const matchesIn = (query: string, label: string, before: string | undefined): string => `Matches for "${query}" in ${label}${beforeRef(before)}:`;
export const note = (text: string): string => `Note: ${text}`;
export const SESSION_HITS = "Session history (includes tool calls and pre-compaction entries):";
export const CHAT_HITS = "Chat messages:";
export function searchCall(query: string, all: boolean, place: string, before: string, limit: number | undefined): string {
  const where = all ? "all: true, " : place === "" ? "" : `in: ${JSON.stringify(place)}, `;
  const most = limit === undefined ? "" : `, limit: ${String(limit)}`;
  return `history({ query: ${JSON.stringify(query)}, ${where}before: "${before}"${most} })`;
}
export const olderMatches = (call: string): string => `More older matches: ${call}`;
export const unsearched = (source: "Session history" | "Chat", ref: string, call: string): string => `${source} before ${ref} not searched yet: ${call}`;
export const READ_A_REF = 'Call history({ action: "read", ref: "<ref>" }) to inspect surrounding context.';

export const TWO_THREADS = "`ref` and `before` name different threads. Pass only `before`, or both from one thread.";
export const invalidRef = (raw: string): string =>
  `Invalid reference "${raw}". Expected e<id>, th_...#e<id>, m<seq>, th_...#m<seq>, or a thread ID (th_...).`;
export const invalidBefore = (raw: string): string =>
  `Invalid \`before\` "${raw}". Expected e<id>, th_...#e<id>, m<seq>, or th_...#m<seq>. To read a whole thread, pass its ID as \`ref\`.`;
export const invalidSearchBefore = (raw: string): string =>
  `Invalid \`before\` "${raw}". Expected e<id>, th_...#e<id>, m<seq>, or th_...#m<seq>.`;
export const noLocalSession = (label: string, threadId: string): string =>
  `You have no local session for ${label}. Use thread({ action: "read", thread: "${threadId}" }) to read its chat messages.`;
export const noEarlierEntries = (ref: string, label: string): string => `No earlier session entries before ${ref} in ${label}.`;
export const noEntries = (label: string): string => `No session entries found in ${label}.`;
export const entriesBeforeCompaction = (head: number, label: string): string =>
  `Session entries before compaction (e${String(head)}) in ${label}, oldest first:`;
export const entriesIn = (label: string): string => `Session entries in ${label}, oldest first:`;
export const earlierEntries = (ref: string): string => `Earlier entries exist. Call history({ action: "read", before: "${ref}" }) to read further back.`;
export const laterEntries = (ref: string, limit: number): string =>
  `Later entries didn't fit. Call history({ action: "read", ref: "${ref}", limit: ${String(limit)} }) to read them.`;

export const noMessagesAround = (seq: number, label: string): string => `No messages around seq ${String(seq)} in ${label}.`;
export const MATCH = " <-- match";
export const chatMessagesIn = (heading: string): string => `Chat messages in ${heading}, oldest first:`;
export const earlierMessages = (ref: string): string => `To read earlier messages, call history({ action: "read", before: "${ref}" }).`;

export const ALL_PLACES = "all readable channels and sessions";
export const NO_THREAD_TO_SEARCH = 'This session has no thread. Pass `all: true` or `in` with a thread ID, "@name", or "#room".';
export const NAMES_NEED_CHAT =
  "Chat is not reachable right now, so named rooms and DMs can't be resolved. Omit `in` to search this thread, or pass a thread ID.";
export const BAD_IN = 'in must be a thread ID (th_...), "@name", "@name/<thread>", "#room", or "#room/<thread>".';
export const BARE_ID_WITHOUT_CHAT = "Chat is not reachable right now. Pass a bare thread ID (th_...) or try again later.";
export const NO_THREAD_TO_READ = "This session has no thread. Pass `ref` or `in` with a thread ID.";

export const PRE_COMPACTION = " [pre-compaction]";
export const dmPlace = (name: string, named: string, threadId: string): string => `DM with @${name}${named} (${threadId})`;
export const othersDmPlace = (channel: string, named: string, threadId: string): string => `DM (${channel})${named} (${threadId})`;

export const INPUT = "input";
export const HEARD = "heard";
export const UPDATE = "update";
export const RESTART = "restart";
export const ASSISTANT = "assistant";
export const TOOL_CALL = "tool call";
export const COMPACTION = "compaction";
export const RESET = "reset";
export const toolKind = (tool: string): string => `tool ${tool}`;
export const toolResultKind = (tool: string, isError: boolean): string => {
  const status = isError ? " (error)" : "";
  return `tool ${tool}${status}`;
};

export const compacted = (head: number | undefined): string => {
  const summarized = head === undefined ? "" : ` (entries before e${String(head)} summarized)`;
  return `--- session compacted${summarized} ---`;
};
export const SESSION_RESET = "--- session reset ---";
export const call = (made: string): string => `call: ${made}`;
export const callNotRun = (made: string, reason: string): string => `call (${reason.replace(/\.$/, "")}): ${made}`;
export const IMAGE = "[image]";

const characters = (count: number): string => `${String(count)} ${count === 1 ? "character" : "characters"}`;
const readOne = (ref: string): string => `history({ action: "read", ref: "${ref}", limit: 1 })`;
export const middleCut = (start: string, cut: number, end: string): string => `${start}… (${characters(cut)} cut) …${end}`;
export const textBefore = (count: number, ref: string): string => `(${characters(count)} before this: ${readOne(ref)})`;
export const textAfter = (count: number, ref: string): string => `(${characters(count)} after this: ${readOne(ref)})`;
export const READ_SHORTENED = `To read a shortened entry: ${readOne("<ref>")}`;

/** One line for what `history` answered earlier, from its first line. */
export function earlierHistory(output: string): string {
  const [heading = ""] = output.split("\n", 1);
  const query = /^(?:Matches|No matches) for "(.*)" in /.exec(heading)?.[1];
  if (query === undefined) return `[history: ${heading.replace(/[:.]$/, "")}]`;
  const hits = output.match(/^- \[/gm)?.length ?? 0;
  return `[history search "${query}" — ${String(hits)} ${hits === 1 ? "hit" : "hits"}]`;
}
