import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import {
  AgentDoc,
  configure,
  type Conversation,
  type Harness,
  LiveDoc,
  type LiveRun,
  type ModelRef,
  type Tx,
} from "@earendil-works/pi-durable";
import type { ModelId } from "../../contracts/agent/index.ts";
import type { Pictures } from "../host/durable.ts";
import { type Breadcrumb, fitHeard, HEARD_BUDGET, HEARD_PICTURES, type HeardEvent, type Picture } from "../inputs/index.ts";
import {
  FeedDoc,
  learnPlace,
  openSession,
  type SessionDefaults,
  sessionIn,
  sessionOfThread,
  type SessionRecord,
  SessionsDoc,
  WatchesDoc,
} from "../records/durable.ts";
import { HeardEntry } from "../transcript/durable.ts";
import { runOf, takeUp, type TurnTask } from "../turns/durable.ts";
import { settleWatch as settleInCommit } from "../watches/durable.ts";
import type { Admissions } from "./admissions.ts";

const context = BACKGROUND_CONTEXT;

export type StopWork = (harness: Harness, conversation: Conversation, context: Context) => Promise<void>;

export interface FromSessions {
  stopWork: StopWork;
  requireModel(model: ModelRef): Promise<void>;
}

const idOf = (model: { provider: string; modelId: string }): ModelId => ({ provider: model.provider, id: model.modelId });

const HEAR_TRIES = 3;

type Tried = { kind: "heard" } | { kind: "unheard" } | { kind: "more"; pictures: readonly Picture[] };

function hearingIn(session: SessionRecord, run: LiveRun | undefined, event: HeardEvent) {
  if (run === undefined || run.afterRun !== undefined) return undefined;
  if (event.kind === "posted" && session.heardSeqs?.includes(event.seq) === true) return undefined;
  const id = runOf(run);
  const { chars = 0, pictures = 0 } = session.heard?.run === id ? session.heard : {};
  const fitted = fitHeard(event, { chars: HEARD_BUDGET - chars, pictures: HEARD_PICTURES - pictures });
  if (fitted === undefined) return undefined;
  const pictured = pictures + fitted.pictures.length;
  return { ...fitted, heard: { run: id, chars: chars + fitted.text.length, ...(pictured === 0 ? {} : { pictures: pictured }) } };
}

export function createAdmissions(
  harness: Harness,
  defaults: SessionDefaults,
  turn: TurnTask,
  acts: FromSessions,
  breadcrumbs: () => Promise<readonly Breadcrumb[]>,
  pictures: Pictures,
): Admissions {
  let reading: string | undefined;
  const moveCursor = async (tx: Tx, seq: number): Promise<void> => {
    const feed = await tx.doc(FeedDoc);
    feed.cursor = seq;
    if (reading !== undefined) feed.store = reading;
  };

  return {
    async cursor() {
      return (await harness.snapshot(FeedDoc, context))?.cursor ?? undefined;
    },

    async readingStore(store) {
      const feed = await harness.snapshot(FeedDoc, context);
      const lost = feed !== undefined && feed.cursor !== null && feed.store !== store;
      if (lost) {
        await harness.commit(async (tx) => {
          const kept = await tx.doc(FeedDoc);
          kept.cursor = 0;
          kept.store = store;
        }, context);
      }
      reading = store;
      return lost;
    },

    async setCursor(seq) {
      await harness.commit((tx) => moveCursor(tx, seq), context);
    },

    async looked(threadId) {
      return (await sessionOfThread(harness, threadId, context))?.looked;
    },

    async heardSeqs(threadId) {
      return (await sessionOfThread(harness, threadId, context))?.heardSeqs ?? [];
    },

    async isBusy(threadId) {
      const known = await sessionOfThread(harness, threadId, context);
      if (known === undefined) return false;
      const live = await harness.snapshot(LiveDoc, known.conversationId, context);
      return live?.run !== undefined && live.run.afterRun === undefined;
    },

    async hear(draft, position = draft.event.seq) {
      const known = await sessionOfThread(harness, draft.threadId, context);
      if (known === undefined) return false;
      const { conversationId } = known;
      const conversation = await harness.conversation(conversationId, context);
      if (conversation === undefined) return false;
      const planned = hearingIn(known, (await harness.snapshot(LiveDoc, conversationId, context))?.run, draft.event);
      if (planned === undefined) return false;
      let wanted: readonly Picture[] = planned.pictures;
      const shown: (ImageContent | TextContent)[] = [];
      const write = async (tx: Tx): Promise<Tried> => {
        const session = sessionIn((await tx.doc(SessionsDoc)).sessions, draft.threadId);
        if (session === undefined) return { kind: "unheard" };
        const hearing = hearingIn(session, (await tx.doc(LiveDoc, conversationId)).run, draft.event);
        if (hearing === undefined) return { kind: "unheard" };
        if (hearing.pictures.length > shown.length) return { kind: "more", pictures: hearing.pictures };
        const images = shown.slice(0, hearing.pictures.length);
        const content = images.length === 0 ? hearing.text : [{ type: "text" as const, text: hearing.text }, ...images];
        const entry = {
          kind: HeardEntry.kind,
          model: [{ role: "user" as const, content, timestamp: draft.at }],
          data: {
            eventId: draft.event.id,
            seq: draft.event.seq,
            ...(hearing.clipped ? { clipped: true as const } : {}),
          },
        };
        await conversation.admit(tx, { type: "write", requestId: `heard:${draft.event.id}`, entry });
        await moveCursor(tx, position);
        session.heard = hearing.heard;
        if (draft.event.kind === "posted") {
          session.heardSeqs = [...(session.heardSeqs ?? []), draft.event.seq];
        }
        return { kind: "heard" };
      };
      for (let tries = 0; tries < HEAR_TRIES; tries += 1) {
        for (const picture of wanted.slice(shown.length)) shown.push(await pictures.show(picture));
        const tried = await harness.commit(write, context);
        if (tried.kind !== "more") return tried.kind === "heard";
        wanted = tried.pictures;
      }
      return false;
    },

    async stopWork(threadId) {
      const known = await sessionOfThread(harness, threadId, context);
      if (known === undefined) return;
      const conversation = await harness.conversation(known.conversationId, context);
      if (conversation !== undefined) await acts.stopWork(harness, conversation, context);
    },

    async modelOf(threadId) {
      const known = await sessionOfThread(harness, threadId, context);
      const home = idOf(defaults.model);
      if (known === undefined) return { used: home, home };
      const own = (await harness.snapshot(AgentDoc, known.conversationId, context))?.model;
      return { used: own === undefined ? home : idOf(own), home };
    },

    async useModel({ threadId, channelId }, model) {
      const wanted: ModelRef = model === null ? defaults.model : { provider: model.provider, modelId: model.id };
      if (model !== null) await acts.requireModel(wanted);
      return harness.commit(async (tx) => {
        const session = await openSession(tx, defaults, { threadId, channelId });
        const { conversationId } = session;
        const had = (await tx.doc(AgentDoc, conversationId)).model;
        const before = had === undefined ? idOf(defaults.model) : idOf(had);
        await configure(tx, conversationId, { model: wanted });
        return { before, now: idOf(wanted) };
      }, context);
    },

    fixedModel: () => undefined,

    async effortOf(threadId) {
      const known = await sessionOfThread(harness, threadId, context);
      return known?.effort ?? defaults.effort;
    },

    async useEffort({ threadId, channelId }, effort) {
      return harness.commit(async (tx) => {
        const session = await openSession(tx, defaults, { threadId, channelId });
        const before = session.effort ?? defaults.effort;
        if (effort === null) delete session.effort;
        else session.effort = effort;
        const now = effort ?? defaults.effort;
        await configure(tx, session.conversationId, { thinkingLevel: now });
        return { before, now };
      }, context);
    },

    async admit(draft, position = draft.event.seq) {
      const crumbs = await breadcrumbs();
      await harness.commit(async (tx) => {
        await moveCursor(tx, position);
        const session = await openSession(tx, defaults, { threadId: draft.threadId, channelId: draft.channelId });
        if (draft.place !== undefined) learnPlace(session, draft.place);
        if (draft.backlog !== undefined) {
          const looked = Math.max(session.looked ?? 0, draft.event.seq);
          session.looked = looked;
          if (session.heardSeqs !== undefined) {
            const remaining = session.heardSeqs.filter((seq) => seq > looked);
            if (remaining.length === 0) delete session.heardSeqs;
            else session.heardSeqs = remaining;
          }
        }
        await takeUp(tx, turn, session.conversationId, draft, crumbs);
      }, context);
    },

    async watches() {
      return Object.values((await harness.snapshot(WatchesDoc, context))?.open ?? {});
    },

    async settleWatch(id, result, at, position) {
      const crumbs = await breadcrumbs();
      await harness.commit(async (tx) => {
        await moveCursor(tx, position);
        await settleInCommit(tx, turn, id, result, at, crumbs);
      }, context);
    },
  };
}
