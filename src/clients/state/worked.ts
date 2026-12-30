import type { AgentShown, GatewayLink, LinkStatus } from "../network/index.ts";
import { type AgentView, processesOf } from "./agents.ts";
import { channelsOf } from "./channels.ts";
import { amongNewest, type HeldSession, type Holdings, type OpenThread } from "./holdings.ts";
import {
  agentEntries,
  type ChannelThreads,
  type Model,
  type Open,
  type Place,
  processOutputKey,
  type SessionView,
  type ThreadView,
} from "./model.ts";

/**
 * The model with what the held objects show worked in: what the gateway
 * lists, the person's channels and their threads, the open thread and the
 * sessions behind it, and what each agent that is held says of itself. A room
 * the person joins while reading it is theirs from then on.
 */
export function worked(model: Model, held: Holdings, link: GatewayLink): Model {
  const shownRoster = held.roster.shown();
  const versions = link.versions() ?? model.listing?.versions;
  const machine = link.machine() ?? model.listing?.machine;
  const listing = shownRoster === undefined ? model.listing : { ...shownRoster, versions, machine };
  const linked = (kind: "chat" | "agent", member?: string): boolean =>
    listing?.programs.some((program) => program.kind === kind && (member === undefined || program.member === member)) ?? false;
  const shownChat = held.chat.shown();
  const { dms, rooms, readOnly } = channelsOf(
    shownChat?.channels ?? [],
    shownChat?.readOnlyChannels ?? [],
    shownChat?.wrote ?? {},
    (id) => held.channel(id)?.shown(),
    agentEntries({ ...model, listing }),
  );
  const open = following(model.open, rooms, readOnly, shownChat !== undefined);
  const { item } = open;
  const reached = (session: HeldSession): boolean => session.held.status(linked("agent", session.agent)).state === "up";
  const behind: Model["behind"] = {};
  if (item !== undefined) {
    for (const [id, session] of held.sessions()) {
      const view = sessionViewOf(session, item.side === id, reached(session));
      if (view !== undefined) behind[id] = view;
    }
  }
  const agents: Model["agents"] = {};
  for (const [id, each] of held.agents()) {
    const own = each.status(linked("agent", id));
    agents[id] = agentViewOf(each.shown(), waiting(own, [held.sessions().get(id)?.held.status(linked("agent", id))]), own.state === "up");
  }
  // Drop cached process outputs for processes that are no longer running.
  const activeProcs = new Set<string>();
  for (const id of Object.keys(agents)) {
    for (const proc of processesOf({ agents }, id)) activeProcs.add(processOutputKey(id, proc.id));
  }
  let processOutputs = model.processOutputs;
  if (Object.keys(processOutputs).some((key) => !activeProcs.has(key))) {
    processOutputs = Object.fromEntries(Object.entries(processOutputs).filter(([key]) => activeProcs.has(key)));
  }

  const channels = [...(shownChat?.channels ?? []), ...(shownChat?.readOnlyChannels ?? [])];
  const chat = waiting(held.chat.status(linked("chat")), [
    held.thread()?.held.status(linked("chat")),
    ...channels.map((channel) => held.channel(channel.id)?.status(linked("chat"))),
  ]);
  return {
    ...model,
    listing,
    open,
    gateway: link.status(),
    chat,
    me: shownChat?.you ?? model.me,
    dms,
    rooms,
    readOnly,
    thread: threadViewOf(held.thread(), item?.at?.message),
    behind,
    agents,
    processOutputs,
  };
}

function agentViewOf(shown: AgentShown | undefined, link: LinkStatus, live: boolean): AgentView {
  const said = shown?.refusal === null ? shown : undefined;
  return {
    link,
    live,
    sigil: shown?.sigil ?? null,
    pigment: shown?.pigment ?? null,
    refusal: shown?.refusal?.words,
    defaultModel: shown?.model ?? undefined,
    harness: shown?.harness ?? null,
    effort: shown?.effort ?? null,
    sessions: said?.sessions,
    triggers: said?.triggers,
    onceTriggers: said?.onceTriggers ?? [],
    processes: said?.processes ?? [],
    watches: said?.watches ?? [],
  };
}

/**
 * Where the link to a program stands, from its main object's `status`, or
 * waiting for another version when any of `others`, more of what is held of
 * it, waits for that, since a release may change one object and not another.
 */
function waiting(status: LinkStatus, others: readonly (LinkStatus | undefined)[]): LinkStatus {
  const other = others.some((each) => each?.state === "down" && each.why.kind === "other-version");
  return other ? { state: "down", why: { kind: "other-version" } } : status;
}

/**
 * What is open, following its room: a room the person read and has since
 * joined becomes theirs, one they were taken out of becomes one they read, and
 * once chat lists the person's channels, one deleted closes with what was open
 * in it.
 */
function following(open: Open, rooms: Record<string, ChannelThreads>, readOnly: Record<string, ChannelThreads>, listed: boolean): Open {
  const now = (place: Place): Place | undefined => {
    if (place.kind === "agent") return place;
    const kind = rooms[place.id] !== undefined ? "room" : readOnly[place.id] !== undefined ? "read-only" : undefined;
    if (kind === undefined) return listed ? undefined : place;
    return kind === place.kind ? place : { kind, id: place.id };
  };
  const list = open.list === undefined ? undefined : now(open.list);
  const { item } = open;
  const place = item === undefined ? undefined : now(item.place);
  if (list === open.list && (item === undefined || place === item.place)) return open;
  if (open.list !== undefined && list === undefined) return { list: undefined, item: undefined };
  return { list, item: item !== undefined && place !== undefined ? { ...item, place } : undefined };
}

/**
 * The open thread as it now stands, or none while chat has not shown it or
 * refuses it: its newest messages, or, while it is open at a message older
 * than those, the messages around that one.
 */
function threadViewOf(open: OpenThread | undefined, at: string | undefined): ThreadView | undefined {
  const shown = open?.held.shown();
  if (open === undefined || shown === undefined || shown.refusal !== null || shown.thread === null) return undefined;
  const { thread, earlier, readOnly, unread } = shown;
  const around = at !== undefined && open.around?.at === at && !amongNewest(open, at) ? open.around.messages : undefined;
  return { thread, messages: around ?? shown.messages, earlier, readOnly, unread: unread ?? 0, firstNew: open.firstNew, around: around !== undefined };
}

/**
 * A session held as a view, whether its agent is `reached`, with what was read
 * back before its window when it is on show `whole` and that follows on from
 * the window.
 */
function sessionViewOf(session: HeldSession, whole: boolean, reached: boolean): SessionView | undefined {
  const shown = session.held.shown();
  if (shown === undefined || shown.refusal !== null || shown.status === null) return undefined;
  const { window, status, effort } = shown;
  const { older } = session;
  if (window.before === null || older === undefined || older.from !== window.before || !whole) {
    return { items: window.items, before: window.before, status, effort, reached };
  }
  return { items: [...older.items, ...window.items], before: older.before, status, effort, reached };
}
