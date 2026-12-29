import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import type { Models } from "@earendil-works/pi-ai";
import {
  type CommitPublication,
  type Conversation,
  type ConversationId,
  type ConversationView,
  configure,
  type EntryId,
  type EntryRecord,
  GenerationTask,
  type Harness,
  InboxDoc,
  type ModelRef,
  type Observation,
  type WatchCall,
  type WatchEnd,
} from "@earendil-works/pi-durable";
import {
  type AgentModel,
  type DefaultModel,
  type Effort,
  noSessionYet,
  type QueuedInput,
  type SessionPage,
  type SessionPicture,
  type SessionStatus,
  type SessionSummary,
  type Settlement,
  type Submitted,
} from "../../contracts/agent/index.ts";
import { type FollowAttach, follow } from "../../lib/follow/index.ts";
import { refuse } from "../../lib/refusal/index.ts";
import { onCommits, type SignInOf } from "../host/durable.ts";
import { type SessionDefaults, sessionAgent, sessionOfThread, type SessionRecord, SessionsDoc } from "../records/durable.ts";
import { placeShown } from "../inputs/index.ts";
import { entryById, imagesIn } from "../transcript/durable.ts";
import { waitingIn } from "../turns/durable.ts";
import { listModels } from "./models.durable.ts";
import { stopWork } from "./service.durable.ts";
import { pageOf, queuedOf, statusOf, type TakesPictures, unfinishedCalls, windowOf } from "./session-view.durable.ts";
import { waitForSettlement } from "./settlement.durable.ts";

const context = BACKGROUND_CONTEXT;

const SLACK = 8;

export type SessionShown = { made: boolean; window: SessionPage; status: SessionStatus | null };

const NOT_MADE: SessionShown = { made: false, window: { items: [], before: null }, status: null };

export type HomeModel = { readonly model: ModelRef; readonly fromHome: boolean };

const noSuchImage = (address: string, entry: number, index: number): string =>
  `The session behind ${address} has no image ${String(index)} in entry ${String(entry)}.`;

export function shownOf(
  view: ConversationView | null,
  queued: readonly QueuedInput[],
  home: ModelRef,
  takesPictures: TakesPictures,
  signInOf: SignInOf | undefined,
): SessionShown {
  return view === null ? NOT_MADE : { made: true, window: windowOf(view, takesPictures), status: statusOf(view, home, queued, signInOf) };
}

/** The agent's sessions, each sitting behind one real thread and addressed by its thread ID. */
export interface Sessions {
  list(): Promise<SessionSummary[]>;
  readonly listed: FollowAttach<SessionSummary[]>;
  view(address: string): FollowAttach<ConversationView | null>;
  queued(address: string): FollowAttach<QueuedInput[]>;
  readonly homeModel: FollowAttach<HomeModel>;
  /** Derived session view combining conversation view, queued inputs, and home model. */
  shown(address: string): { from: readonly [FollowAttach<ConversationView | null>, FollowAttach<QueuedInput[]>, FollowAttach<HomeModel>]; to(values: readonly [ConversationView | null, QueuedInput[], HomeModel]): SessionShown };
  effortOf(address: string): FollowAttach<Effort | null>;
  readonly defaultModel: FollowAttach<DefaultModel>;
  readonly defaultEffort: FollowAttach<Effort | null>;
  read(address: string, before: number, limit: number, context: Context): Promise<SessionPage>;
  /** The image at `index` among those of an entry of a session, as the model was shown it. */
  image(address: string, entry: number, index: number, context: Context): Promise<SessionPicture>;
  /** Whether a model takes pictures, as the agent's model runtime lists it: one it doesn't list is taken to. */
  readonly takesPictures: TakesPictures;
  readonly signInOf: SignInOf | undefined;
  steer(address: string, text: string, request: string, context: Context): Promise<Submitted>;
  wait(address: string, submission: number, context: Context): Promise<Settlement>;
  stop(address: string, context: Context): Promise<void>;
  models(): Promise<AgentModel[]>;
  readonly defaults: SessionDefaults;
  fromHome(): boolean;
  applyDefaults(): Promise<void>;
  /**
   * Have every session follow the model and the effort the home names now, in
   * one commit, so that no request has one without the other. When only the
   * effort is another, the sessions keep their models. A session with an effort
   * of its own keeps that.
   */
  followHome(home: HomeModel, effort: Effort): Promise<void>;
}

function changesList(publication: CommitPublication): boolean {
  return publication.changes.some(
    (change) =>
      (change.type === "document" && change.record.kind === SessionsDoc.definition.kind) ||
      (change.type === "task" && change.value.kind === GenerationTask.definition.name),
  );
}

function changesSessions(publication: CommitPublication): boolean {
  return publication.changes.some((change) => change.type === "document" && change.record.kind === SessionsDoc.definition.kind);
}

function changesInbox(publication: CommitPublication, of: ConversationId | undefined): boolean {
  return publication.changes.some(
    (change) => change.type === "document" && change.record.kind === InboxDoc.definition.kind && (of === undefined || change.conversationId === of),
  );
}

export function createSessions(harness: Harness, start: SessionDefaults, models: Models, fromHome = true, signInOf?: SignInOf): Sessions {
  const takesPictures: TakesPictures = (provider, id) => models.getModel(provider, id)?.input.includes("image") ?? true;
  let homeModel: HomeModel = { model: start.model, fromHome };
  let homeEffort = start.effort;
  const defaults: SessionDefaults = {
    get model() {
      return homeModel.model;
    },
    cwd: start.cwd,
    get effort() {
      return homeEffort;
    },
  };
  const homeChanged = new Set<() => void>();
  const watchHome = (changed: () => void): (() => void) => {
    homeChanged.add(changed);
    return () => homeChanged.delete(changed);
  };
  const records = async (): Promise<Record<string, SessionRecord>> =>
    (await harness.snapshot(SessionsDoc, context))?.sessions ?? {};
  const conversationOf = async (address: string, at: Context): Promise<Conversation> => {
    const session = await sessionOfThread(harness, address, context);
    const conversation = session === undefined ? undefined : await harness.conversation(session.conversationId, at);
    if (conversation === undefined) refuse(noSessionYet(address));
    return conversation;
  };

  const applyDefaults = async (): Promise<void> => {
    await harness.commit(async (tx) => {
      const sessions = (await tx.doc(SessionsDoc)).sessions;
      for (const session of Object.values(sessions)) {
        await configure(tx, session.conversationId, sessionAgent(defaults, session.effort));
      }
    }, context);
  };

  const list = async (): Promise<SessionSummary[]> => {
    const sessions = await records();
    const working = await sessionsAtWork(harness);
    return Object.entries(sessions)
      .sort(([, a], [, b]) => a.conversationId - b.conversationId)
      .map(([address, session]) => ({
        threadId: address,
        channelId: session.channelId,
        place: placeShown(session.place),
        working: working.has(session.conversationId),
      }));
  };

  const sessions: Sessions = {
    list,

    listed: follow({ read: list, watch: (changed) => onCommits(harness, changesList, changed) }),

    view: (address) => async (observer, at) => {
      const made = await sessionOfThread(harness, address, context);
      if (made !== undefined) return harness.observeConversation(made.conversationId, observer, at);
      const state = { over: false, attaching: false };
      const over = (): boolean => state.over;
      const attaching = (): boolean => state.attaching;
      let observation: Observation<ConversationView> | undefined;
      const end = (how: WatchEnd): void => {
        if (over()) return;
        state.over = true;
        stopWaiting();
        observation?.detach();
        observer.end(how);
      };
      const attach = async (): Promise<void> => {
        if (attaching() || over()) return;
        const session = await sessionOfThread(harness, address, context);
        if (session === undefined || attaching() || over()) return;
        state.attaching = true;
        stopWaiting();
        const early: WatchCall<ConversationView>[] = [];
        const forwarding: { now: boolean } = { now: false };
        const observed = await harness.observeConversation(
          session.conversationId,
          {
            advance(call, called) {
              if (forwarding.now) observer.advance(call, called);
              else early.push(call);
            },
            end,
          },
          context,
        );
        if (over()) return observed.detach();
        observation = observed;
        forwarding.now = true;
        const value = observed.value as unknown as JsonValue;
        observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, context);
        for (const call of early) observer.advance(call, context);
      };
      const failed = (error: unknown): void => end({ kind: "failed", error });
      const stopWaiting = onCommits(harness, changesSessions, () => {
        attach().catch(failed);
      });
      attach().catch(failed);
      return {
        value: null,
        detach() {
          state.over = true;
          stopWaiting();
          observation?.detach();
        },
      };
    },

    queued: (address) => {
      const found: { conversation?: ConversationId } = {};
      return follow({
        read: async () => {
          const session = await sessionOfThread(harness, address, context);
          if (session === undefined) return [];
          found.conversation = session.conversationId;
          const inbox = await harness.snapshot(InboxDoc, session.conversationId, context);
          return queuedOf(inbox?.items ?? [], await waitingIn(harness, session.conversationId, context));
        },
        watch: (changed) => onCommits(harness, (publication) => changesInbox(publication, found.conversation), changed),
      });
    },

    homeModel: follow({ read: () => homeModel, watch: watchHome }),

    shown(address) {
      return {
        from: [sessions.view(address), sessions.queued(address), sessions.homeModel] as const,
        to: ([view, queued, home]) => shownOf(view, queued, home.model, takesPictures, signInOf),
      };
    },

    effortOf: (address) =>
      follow({
        read: async () => (await sessionOfThread(harness, address, context))?.effort ?? null,
        watch: (changed) => onCommits(harness, changesSessions, changed),
      }),

    defaultModel: follow({
      read: () => ({ provider: homeModel.model.provider, id: homeModel.model.modelId, fromHome: homeModel.fromHome }),
      watch: watchHome,
    }),

    defaultEffort: follow({ read: () => homeEffort, watch: watchHome }),

    async read(address, before, limit, at) {
      const conversation = await conversationOf(address, at);
      const wanted = limit + 1;
      const newestFirst: EntryRecord[] = [];
      let cursor;
      do {
        const page = await conversation.entries({ maxEntryId: before as EntryId }, wanted - newestFirst.length, cursor, at);
        newestFirst.push(...page.items);
        cursor = page.next;
      } while (cursor !== undefined && newestFirst.length < wanted);
      const entries = newestFirst.slice(0, limit).reverse();
      const earlier = newestFirst[limit]?.id ?? null;
      const unfinished = unfinishedCalls(entries);
      const newest = entries.at(-1);
      const later =
        unfinished === 0 || newest === undefined
          ? []
          : (await conversation.entries({ minEntryId: (newest.id + 1) as EntryId, order: "ascending" }, unfinished + SLACK, undefined, at)).items;
      return pageOf(entries, earlier, later, takesPictures);
    },

    async image(address, entry, index, at) {
      const conversation = await conversationOf(address, at);
      const found = await entryById(conversation, entry, at);
      const image = found === undefined ? undefined : imagesIn(found)[index];
      if (image === undefined) refuse(noSuchImage(address, entry, index));
      return { mediaType: image.mimeType, data: Uint8Array.from(Buffer.from(image.data, "base64")) };
    },

    takesPictures,

    signInOf,

    async steer(address, text, request, at) {
      const conversation = await conversationOf(address, at);
      const submission = await conversation.submit({ type: "input", content: text, whenBusy: "steer", requestId: request }, at);
      return { submission: submission.id };
    },

    async wait(address, submission, at) {
      return waitForSettlement(harness, await conversationOf(address, at), submission, signInOf, at);
    },

    async stop(address, at) {
      await stopWork(harness, await conversationOf(address, at), at);
    },

    models: () => listModels(models),

    defaults,

    fromHome: () => homeModel.fromHome,

    applyDefaults,

    async followHome(home, effort) {
      const [modelBefore, effortBefore] = [homeModel, homeEffort];
      const another = home.model.provider !== modelBefore.model.provider || home.model.modelId !== modelBefore.model.modelId;
      homeModel = home;
      homeEffort = effort;
      try {
        if (another) await applyDefaults();
        else if (effort !== effortBefore) {
          await harness.commit(async (tx) => {
            for (const session of Object.values((await tx.doc(SessionsDoc)).sessions)) {
              if (session.effort === undefined) await configure(tx, session.conversationId, { thinkingLevel: effort });
            }
          }, context);
        }
      } catch (error) {
        homeModel = modelBefore;
        homeEffort = effortBefore;
        throw error;
      }
      if (another || home.fromHome !== modelBefore.fromHome || effort !== effortBefore) for (const changed of homeChanged) changed();
    },
  };
  return sessions;
}

async function sessionsAtWork(harness: Harness): Promise<Set<number>> {
  const { tasks } = await harness.inspect(context);
  return new Set(tasks.filter(({ record }) => record.kind === GenerationTask.definition.name).map(({ record }) => record.conversationId));
}
