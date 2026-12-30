import type { AgentModel, SessionPicture } from "../../contracts/agent/index.ts";
import { agentCommandIn, type Attachment, fetchFile, type FileToSend, type SearchHit, type ThreadItem } from "../../contracts/chat/index.ts";
import { type Answer, nameKey, valueOf } from "../../contracts/gateway/index.ts";
import type { Backoff } from "../../lib/retry/index.ts";
import { type AgentCalls, CONNECTING, type Dial, Down, keepGateway, problemOf } from "../network/index.ts";
import { onceTriggersIn, processesIn, standingTriggersIn, watchesIn } from "./agents.ts";
import { createAsking } from "./asking.ts";
import { createDrafting, draftKey } from "./drafts.ts";
import { readBack } from "./history.ts";
import { amongNewest, createHoldings } from "./holdings.ts";
import {
  agentEntries,
  agentNameOf,
  agentOfList,
  agentRuns,
  type Farewell,
  farewellOf,
  type Fetched,
  gatewayAhead,
  type HomeLookup,
  type Item,
  type Model,
  NOTHING_READ,
  type Notice,
  openThreadOf,
  type Place,
  processOutputKey,
  sessionBusy,
  sessionsOpen,
  triggerFile,
} from "./model.ts";
import { createMoves } from "./moves.ts";
import { createRenaming } from "./renaming.ts";
import { createSearching } from "./searching.ts";
import { createBrowsing } from "./browsing.ts";
import { createSending } from "./sending.ts";
import { createStore } from "./store.ts";
import { worked } from "./worked.ts";
import { writtenInOpen } from "./written.ts";

export interface ClientStateOptions {
  /** How to dial the gateway, which the client hands it: from Node, at its own socket on this machine or at its entry. */
  dial: Dial;
  /** A device's token, to be you on a machine that joined, or null to be you on the gateway's own socket. */
  token: string | null;
  /** How long a notice stays. 6 seconds by default. */
  noticeMs?: number;
  /** How long sending a message waits for the chat server before saying it was not sent. 20 seconds by default. */
  sendMs?: number;
  /** The pauses between attempts to link to the gateway. Tests shorten them. */
  backoff?: Backoff;
  /** The moment it is, in milliseconds since the epoch, for saying when `/status` read what it shows. The clock by default. */
  now?: () => number;
  /** Whether this machine has a home for an agent that is not running, so that a note can say whether to start it here. */
  homes?: HomeLookup;
  /** Open a new thread with the only agent there is when the person is taken to it, so that what they write first starts it. */
  startOnLanding?: boolean;
  /**
   * Put the gateway's version, `version`, on this machine, as the terminal
   * does when the person writes `/update` and the machine is behind. A client
   * without it doesn't offer `/update`, as a page doesn't, since it comes from
   * the gateway.
   */
  update?: (version: string) => void;
}

/** What a client knows and can do, without a terminal or a page. */
export interface ClientState {
  model(): Model;
  /** Tell `listener` after each change. Returns what stops that. */
  subscribe(listener: (model: Model) => void): () => void;

  /** Open the list of everything an agent takes part in, by its member ID. */
  selectAgent(id: string): void;
  /** Open the list of a room the person is in, by its channel's ID. */
  selectRoom(roomId: string): void;
  /** Open the list of a channel the person is not in and only reads, by its channel's ID. */
  selectReadOnly(channelId: string): void;
  /** Open one of the threads of the open list. */
  openThread(threadId: string): void;
  /** Open a thread from the list of the agent with member ID `agentId`. */
  openFrom(agentId: string, threadId: string): void;
  /** Close what is open in the open list, so that nothing is: on an agent's list, its page stands in the thread's place. */
  closeItem(): void;
  /** Start a thread in `place`, or in the open list's own place when none is given. */
  startThread(place?: Place): void;
  /** In a thread, put the next agent's view of the session behind it on show in place of the conversation. */
  turnOver(): void;
  /** In a thread, put the view of the agent with member ID `agent` of the session behind it on show. */
  showView(agent: string): void;
  /** Say whether the person is looking at the open thread, as the client can tell. */
  look(looking: boolean): void;
  /** Join the room the open thread is in, which the person only reads. */
  joinRoom(): Promise<void>;

  /** Act on what the person wrote in the open thread, with the files that wait to be sent with it. A command takes none, and `/search` is left to the client, which searches as it puts the search in front. */
  write(text: string, files?: readonly FileToSend[]): Promise<boolean>;
  /** Say something in the open thread, or in a new one, with `files`, and say whether it was sent. */
  send(text: string, files?: readonly FileToSend[]): Promise<boolean>;
  drafts<D>(): Map<string, D>;
  /** The draft key for what was typed in `item`: a new thread's moves to the thread it became once its first message was posted. */
  draftKeyOf(item: Item): string;
  /** The bytes of a file that came with a message, or why chat didn't give them. */
  fetchFile(attachment: Attachment): Promise<Fetched<Uint8Array>>;
  /** An image the session behind the open thread of the agent `agent` names, as the model was shown it, or why the agent didn't give it. */
  sessionImage(agent: string, entry: number, index: number): Promise<Fetched<SessionPicture>>;
  /** Name the open thread what `typed` says. */
  rename(typed: string): Promise<void>;
  /** Archive the open thread, or bring it back. */
  archive(archived: boolean): Promise<void>;
  pin(pinned: boolean): Promise<void>;
  mute(muted: boolean): Promise<void>;
  search(query: string): void;
  closeSearch(): void;
  openHit(hit: SearchHit): void;
  /** Tell the person something that came of what they wrote, in a note that goes away by itself. */
  note(notice: Notice): void;
  /** The models the agent of the open DM thread can use now. */
  models(): Promise<AgentModel[] | undefined>;
  /** Read the entries of a folder of the home of the agent whose list is open. */
  readFolder(path: string): void;
  /** Read which files of `context/` the agent whose list is open reads, and what it skips there. */
  readContext(): void;
  /** Read a file of the home of the agent whose list is open. */
  readFile(path: string): void;
  /** Read again what the page of the agent whose list is open shows of its home. */
  readPage(): void;
  readIndex(): void;
  findInHome(query: string): void;
  readThumbnail(path: string): void;
  readLinksTo(path: string, name: string): void;
  /** Keep the output tail of a running background command in `model.processOutputs`, read again every couple of seconds, until the returned function is called. */
  followProcessOutput(agentId: string, procId: string): () => void;
  /** Kill a running background command of `agentId`. */
  killProcess(agentId: string, procId: string): Promise<void>;
  /** Drop an open watch of `agentId` silently. */
  cancelWatch(agentId: string, watchId: string): Promise<void>;
  /** Cancel a pending one-shot trigger of `agentId` silently. */
  cancelTrigger(agentId: string, triggerId: string): Promise<void>;
  /** Fire a standing trigger of `agentId` now. */
  fireTrigger(agentId: string, name: string): Promise<void>;
  /** Turn a standing trigger of `agentId` on or off. */
  switchTrigger(agentId: string, name: string, on: boolean): Promise<void>;
  /** Stop the active turn in the open thread for `agentId` through `Session.stop` (for read-only threads). */
  stopSession(agentId: string): Promise<void>;

  /** The work that goes on if the client is left now, if there is any. */
  farewell(): Farewell | undefined;
  /** Let go of every object held and of the link. The work in agents goes on. */
  close(): Promise<void>;
}

const NOTICE_MS = 6000;
const SEND_MS = 20_000;
/** How long an agent is waited for to show a folder, a file, a process tail, or perform an action. */
const ASKING_MS = 10_000;
const OUTPUT_EVERY_MS = 2_000;

/** The model before anything is known: nothing open, linking to the gateway and chat. */
const startingModel = (homes: HomeLookup | undefined): Model => ({
  me: undefined,
  open: { list: undefined, item: undefined },
  gateway: CONNECTING,
  listing: undefined,
  chat: CONNECTING,
  dms: {},
  rooms: {},
  readOnly: {},
  thread: undefined,
  behind: {},
  agents: {},
  home: NOTHING_READ,
  processOutputs: {},
  notice: undefined,
  status: undefined,
  homes,
  search: undefined,
});

/**
 * The ID of the first of `messages` that is new to the person, the member
 * `me`, when `unread` are: chat counts what others wrote after the read mark,
 * leaving out deleted messages and wake lines, so it is the `unread`th of those
 * from the end, or the earliest of them on show when fewer are.
 */
function firstNewOf(messages: readonly ThreadItem[], unread: number, me: string | undefined): string | undefined {
  let first: string | undefined;
  let counted = 0;
  for (let at = messages.length - 1; at >= 0 && counted < unread; at--) {
    const item = messages[at];
    if (item === undefined || item.kind !== "message" || item.deleted || item.author.id === me) continue;
    first = item.id;
    counted += 1;
  }
  return first;
}

export async function createClientState(options: ClientStateOptions): Promise<ClientState> {
  const link = await keepGateway({ dial: options.dial, token: options.token, ...(options.backoff === undefined ? {} : { backoff: options.backoff }) });
  const held = createHoldings(link, () => store.changed());
  const store = createStore(startingModel(options.homes), {
    noticeMs: options.noticeMs ?? NOTICE_MS,
    worked(model) {
      held.followChannels();
      holdOpen(model);
      return worked(model, held, link);
    },
    follow: () => followModel(),
  });
  const stopLink = link.onChange(() => store.changed());
  const moves = createMoves(store, held, options.startOnLanding === true);
  const drafting = createDrafting();
  const sending = createSending(store, held, moves, drafting, options.sendMs ?? SEND_MS);
  const renaming = createRenaming(store, held, options.sendMs ?? SEND_MS);
  const searching = createSearching(store, held, moves, options.sendMs ?? SEND_MS);
  const asking = createAsking(store, held, options.now ?? Date.now, askAgent);
  const browsing = createBrowsing(store, askAgent);
  let closed = false;
  let looking = false;
  const followedOutputs = new Map<string, { agent: string; id: string; count: number }>();
  const readingOutputs = new Set<string>();
  let outputTimer: ReturnType<typeof setInterval> | undefined;

  /** Hold the agents and what is open, and let go of what was held or read for what was open before. */
  function holdOpen(model: Model): void {
    const { item } = model.open;
    const agent = agentOfList(model.open);
    held.followAgents(agent);
    browsing.useHome(agent);
    held.useThread(item?.thread);
    const sessions = sessionsOpen(model);
    held.useSessions(sessions?.address, sessions?.agents ?? new Set());
  }

  function markRead(): void {
    const thread = held.thread();
    const shown = thread?.held.shown();
    const at = store.model().open.item?.at;
    if (!looking || thread === undefined || shown === undefined || shown.unread === null || (at !== undefined && !amongNewest(thread, at.message))) return;
    if (!thread.met) {
      thread.met = true;
      if (shown.unread > 0) {
        thread.firstNew = firstNewOf(shown.messages, shown.unread, store.model().me?.id);
        store.changed();
      }
    }
    const newest = shown.messages.at(-1);
    if (newest === undefined || shown.unread === 0 || thread.marked === newest.id) return;
    thread.marked = newest.id;
    const failed = (): void => {
      if (thread.marked === newest.id) thread.marked = undefined;
    };
    void held.chat.calls.markRead(newest.id).then((answer) => {
      if (answer.kind !== "done") failed();
    }, failed);
  }

  /** Ask the agent with member ID `agentId` for something: what it shows, or why it could not. */
  async function askAgent<T>(agentId: string, ask: (calls: AgentCalls, signal: AbortSignal) => Promise<Answer<T>>, ms = ASKING_MS): Promise<Fetched<T>> {
    const agent = held.agents().get(agentId);
    try {
      if (agent === undefined) throw new Down({ kind: "not-linked" });
      const status = agent.status(agentRuns(store.model(), agentId));
      if (status.state === "down" && status.why.kind !== "connecting") throw new Down(status.why);
      const answer = await ask(agent.calls, AbortSignal.timeout(ms));
      return answer.kind === "done" ? { value: answer.value } : { problem: { said: answer.words } };
    } catch (error) {
      return { problem: problemOf(error) };
    }
  }

  const readProcessOutput = (agentId: string, procId: string): void => {
    const key = processOutputKey(agentId, procId);
    if (readingOutputs.has(key)) return;
    readingOutputs.add(key);
    void askAgent(agentId, (calls, signal) => calls.processOutput(procId, undefined, signal)).then((read) => {
      readingOutputs.delete(key);
      if (!closed) store.set({ processOutputs: { ...store.model().processOutputs, [key]: read } });
    });
  };

  const stopOutputTimer = (): void => {
    if (outputTimer !== undefined) clearInterval(outputTimer);
    outputTimer = undefined;
  };

  const followProcessOutput = (agentId: string, procId: string): (() => void) => {
    const key = processOutputKey(agentId, procId);
    const followed = followedOutputs.get(key);
    if (followed === undefined) {
      followedOutputs.set(key, { agent: agentId, id: procId, count: 1 });
      readProcessOutput(agentId, procId);
    } else followed.count += 1;
    outputTimer ??= setInterval(() => {
      if (store.model().gateway.state !== "up") return;
      for (const each of followedOutputs.values()) readProcessOutput(each.agent, each.id);
    }, OUTPUT_EVERY_MS);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      const now = followedOutputs.get(key);
      if (now !== undefined && --now.count === 0) followedOutputs.delete(key);
      if (followedOutputs.size === 0) stopOutputTimer();
    };
  };

  async function runAgentAction(
    what: Extract<Notice, { kind: "action-failed" }>["what"],
    agentId: string,
    ask: (calls: AgentCalls, signal: AbortSignal) => Promise<Answer<unknown>>,
  ): Promise<void> {
    const read = await askAgent(agentId, ask);
    if ("problem" in read) {
      store.say({ kind: "action-failed", what, agent: agentNameOf(store.model(), agentId), problem: read.problem });
    }
  }

  const killProcess = (agentId: string, procId: string): Promise<void> =>
    runAgentAction("kill", agentId, (calls, signal) => calls.killProcess(procId, signal));

  const cancelWatch = (agentId: string, watchId: string): Promise<void> =>
    runAgentAction("drop", agentId, (calls, signal) => calls.cancelWatch(watchId, signal));

  const cancelTrigger = (agentId: string, triggerId: string): Promise<void> =>
    runAgentAction("cancel", agentId, (calls, signal) => calls.cancelTrigger(triggerId, signal));

  const fireTrigger = (agentId: string, name: string): Promise<void> =>
    runAgentAction("fire", agentId, (calls, signal) => calls.fire(name, signal));

  const switchTrigger = (agentId: string, name: string, on: boolean): Promise<void> =>
    runAgentAction(on ? "resume" : "pause", agentId, (calls, signal) => calls.switchTrigger(name, on, signal));

  const stopSession = async (agentId: string): Promise<void> => {
    const session = held.sessions().get(agentId);
    try {
      if (session === undefined) throw new Down({ kind: "not-linked" });
      valueOf(await session.held.calls.stop(AbortSignal.timeout(ASKING_MS)));
    } catch (error) {
      store.say({ kind: "action-failed", what: "stop", agent: agentNameOf(store.model(), agentId), problem: problemOf(error) });
    }
  };

  function followModel(): void {
    const thread = held.thread();
    const refusal = thread?.held.shown()?.refusal;
    if (thread !== undefined && refusal !== null && refusal !== undefined && thread.told !== refusal.words) {
      thread.told = refusal.words;
      store.say({ kind: "not-opened", problem: { said: refusal.words } });
    }
    markRead();
    moves.land(agentEntries(store.model()));
    readBack(held, store.model().open, () => store.changed());
  }

  return {
    model: () => store.model(),
    subscribe: (listener) => store.subscribe(listener),
    selectAgent: (id) => moves.selectAgent(id),
    selectRoom: (id) => moves.selectChannel({ kind: "room", id }),
    selectReadOnly: (id) => moves.selectChannel({ kind: "read-only", id }),
    openThread: (threadId) => moves.open(threadId),
    openFrom: (agentId, threadId) => moves.openFrom(agentId, threadId),
    closeItem: () => moves.close(),
    startThread: (place) => sending.startThread(place),
    turnOver: () => moves.turnOver(),
    showView: (agent) => moves.showView(agent),
    look(yes) {
      if (looking === yes) return;
      looking = yes;
      const thread = held.thread();
      if (!yes && thread !== undefined) thread.met = false;
      store.changed();
    },
    async joinRoom() {
      const model = store.model();
      const { item } = model.open;
      const room = item?.place.kind === "read-only" ? model.readOnly[item.place.id]?.channel : undefined;
      if (room?.kind !== "room" || model.me === undefined) return;
      const me = model.me.id;
      try {
        if (model.chat.state === "down") throw new Down(model.chat.why);
        const answered = AbortSignal.timeout(options.sendMs ?? SEND_MS);
        valueOf(await held.chat.calls.addMembers(room.id, [me], answered));
      } catch (error) {
        store.say({ kind: "not-joined", problem: problemOf(error) });
      }
    },
    async write(text, files = []) {
      const model = store.model();
      const threadId = model.open.item?.thread;
      const written = writtenInOpen(model, text, options.update !== undefined);
      if (files.length > 0 && written.do !== "post") {
        store.say({ kind: "files-with-command" });
        return false;
      }
      switch (written.do) {
        case "status":
          asking.readStatus();
          return true;
        case "model":
          asking.showModel();
          return true;
        case "effort":
          asking.showEffort();
          return true;
        case "devices":
          asking.readDevices();
          return true;
        case "take-back":
          void asking.takeBack(written.device);
          return true;
        case "rename":
          void renaming.rename(written.name);
          return true;
        case "name":
          store.say({ kind: "thread-name", name: openThreadOf(model)?.name ?? null });
          return true;
        case "archive":
          void renaming.archive(written.archived);
          return true;
        case "pin":
          void renaming.pin(written.pinned);
          return true;
        case "mute":
          void renaming.mute(written.muted);
          return true;
        case "search":
          return true;
        case "kill": {
          const procs = threadId === undefined ? [] : processesIn(model, threadId);
          if (procs.length === 0) {
            store.say({ kind: "no-processes" });
            return true;
          }
          const matched = written.id === undefined ? (procs.length === 1 ? procs[0] : undefined) : procs.find((each) => each.process.id === written.id);
          if (matched === undefined) {
            store.say({ kind: "many-processes", ids: procs.map((each) => each.process.id) });
            return true;
          }
          void killProcess(matched.agent, matched.process.id);
          return true;
        }
        case "drop": {
          const watches = threadId === undefined ? [] : watchesIn(model, threadId);
          if (watches.length === 0) {
            store.say({ kind: "no-watches" });
            return true;
          }
          const names = [...new Set(watches.map((each) => each.watch.onAgentName))];
          const wanted = written.agent === undefined ? (names.length === 1 ? names[0] : undefined) : names.find((name) => nameKey(name) === nameKey(written.agent ?? ""));
          if (wanted === undefined) {
            store.say({ kind: "many-watches", agents: names });
            return true;
          }
          for (const each of watches.filter((item) => nameKey(item.watch.onAgentName) === nameKey(wanted))) {
            void cancelWatch(each.agent, each.watch.id);
          }
          return true;
        }
        case "cancel": {
          const onces = threadId === undefined ? [] : onceTriggersIn(model, threadId);
          if (onces.length === 0) {
            store.say({ kind: "no-triggers", action: "cancel" });
            return true;
          }
          const matched =
            written.target === undefined
              ? onces.length === 1
                ? onces[0]
                : undefined
              : onces.find((each) => each.trigger.id === written.target);
          if (matched === undefined) {
            store.say({ kind: "many-triggers", action: "cancel", names: onces.map((each) => each.trigger.id) });
            return true;
          }
          void cancelTrigger(matched.agent, matched.trigger.id);
          return true;
        }
        case "pause":
        case "resume": {
          const on = written.do === "resume";
          const matching = threadId === undefined ? [] : standingTriggersIn(model, threadId).filter((each) => each.trigger.on !== on);
          if (matching.length === 0) {
            store.say({ kind: "no-triggers", action: written.do });
            return true;
          }
          const matched =
            written.name === undefined
              ? matching.length === 1
                ? matching[0]
                : undefined
              : matching.find((each) => nameKey(each.trigger.name) === nameKey(written.name ?? ""));
          if (matched === undefined) {
            store.say({ kind: "many-triggers", action: written.do, names: matching.map((each) => each.trigger.name) });
            return true;
          }
          void switchTrigger(matched.agent, matched.trigger.name, on);
          return true;
        }
        case "update": {
          const ahead = gatewayAhead(model);
          if (ahead === undefined) store.say({ kind: "nothing-to-update", gateway: model.listing?.versions?.shrimpy });
          else options.update?.(ahead);
          return true;
        }
        case "refuse":
          store.say(written.notice);
          return false;
        case "post": {
          const isStop = agentCommandIn(text)?.command === "stop";
          const hadTurn =
            isStop &&
            threadId !== undefined &&
            ((openThreadOf(model)?.working.length ?? 0) > 0 ||
              Object.values(model.behind).some((view) => view.reached && sessionBusy(view.status)));
          const sent = await sending.send(text, files);
          if (sent && isStop && threadId !== undefined) {
            const nowModel = store.model();
            const procs = processesIn(nowModel, threadId).length;
            const waitingOn = [...new Set(watchesIn(nowModel, threadId).map((each) => each.watch.onAgentName))];
            const trigs = onceTriggersIn(nowModel, threadId).length + standingTriggersIn(nowModel, threadId).length;
            if (procs > 0 || waitingOn.length > 0 || trigs > 0) {
              store.say({ kind: "stop-still-going", hadTurn, processes: procs, waitingOn, triggers: trigs });
            }
          }
          return sent;
        }
      }
    },
    send: (text, files) => sending.send(text, files),
    drafts: () => drafting.drafts(),
    draftKeyOf: (item) => draftKey(item.thread === undefined && item.start !== undefined ? { place: item.place, thread: moves.threadOf(item.start) } : item),
    async fetchFile(attachment) {
      try {
        const bytes = await fetchFile(attachment.size, async (offset, length) =>
          valueOf(await held.chat.calls.download(attachment.id, offset, length, AbortSignal.timeout(options.sendMs ?? SEND_MS))),
        );
        return { value: bytes };
      } catch (error) {
        return { problem: problemOf(error) };
      }
    },
    async sessionImage(agent, entry, index) {
      const session = held.sessions().get(agent);
      try {
        if (session === undefined) throw new Down({ kind: "not-linked" });
        return { value: valueOf(await session.held.calls.image(entry, index, AbortSignal.timeout(options.sendMs ?? SEND_MS))) };
      } catch (error) {
        return { problem: problemOf(error) };
      }
    },
    rename: (typed) => renaming.rename(typed),
    archive: (archived) => renaming.archive(archived),
    pin: (pinned) => renaming.pin(pinned),
    mute: (muted) => renaming.mute(muted),
    search: (query) => searching.search(query),
    closeSearch: () => searching.closeSearch(),
    openHit: (hit) => searching.openHit(hit),
    note: (notice) => store.say(notice),
    models: () => asking.models(),
    readFolder: (path) => browsing.readFolder(path),
    readContext: () => browsing.readContext(),
    readFile: (path) => browsing.readFile(path),
    readIndex: () => browsing.readIndex(),
    findInHome: (query) => browsing.findInHome(query),
    readThumbnail: (path) => browsing.readThumbnail(path),
    readLinksTo: (path, name) => browsing.readLinksTo(path, name),
    readPage() {
      const model = store.model();
      const agent = agentOfList(model.open);
      if (agent === undefined) return;
      for (const trigger of model.agents[agent]?.triggers ?? []) browsing.readFile(triggerFile(trigger.name));
    },
    followProcessOutput,
    killProcess,
    cancelWatch,
    cancelTrigger,
    fireTrigger,
    switchTrigger,
    stopSession,
    farewell: () => farewellOf(store.model()),
    async close() {
      if (closed) return;
      closed = true;
      stopOutputTimer();
      searching.stop();
      browsing.useHome(undefined);
      store.close();
      stopLink();
      held.release();
      await link.close();
    },
  };
}
