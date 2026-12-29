import { defineFacet, type Facet, type FollowAttach } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import {
  Agent,
  type AgentModel,
  AgentPresence,
  type DefaultModel,
  type Effort,
  type Harness,
  type HomeContext,
  type HomeEntry,
  type HomeFile,
  type HomeFound,
  type HomeIndex,
  type HomePicture,
  type ModelId,
  noSessionYet,
  type Occurrence,
  type OnceTrigger,
  type ProcessOutput,
  type ProcessSummary,
  type Reloaded,
  type RequestPage,
  Session,
  type SessionPage,
  type SessionPicture,
  type SessionRequest,
  type SessionStatus,
  type SessionSummary,
  type Settlement,
  type Submitted,
  type TriggerDetail,
  type TriggerSummary,
  type WatchSummary,
} from "../contracts/agent/index.ts";
import { type Answer, done, type LiveRoster, type Principal, type Refused, refused } from "../contracts/gateway/index.ts";
import { follow } from "../lib/follow/index.ts";
import { isRefusal, refuse } from "../lib/refusal/index.ts";
import { type Caller, callerOf, check, type Permission, refusalFor } from "./access/index.ts";
import { contextIn, fileAt, filesIn, folderAt, type HomePaths, linesWith, thumbnailAt } from "./home/index.ts";
import type { KeptLook } from "./look.ts";

/** Client-facing session state: whether the session exists, recent items window, and status. */
export type SessionShown = { made: boolean; window: SessionPage; status: SessionStatus | null };

/** Derived value computed from one or more `FollowAttach` sources, matching Chord's `self.derive`. */
export interface Derived<T> {
  readonly from: readonly FollowAttach<unknown>[];
  to(values: never): T;
}

/** Runtime-agnostic session surface served to clients. */
export interface ServedSessions {
  readonly listed: FollowAttach<SessionSummary[]>;
  shown(address: string): Derived<SessionShown>;
  effortOf(address: string): FollowAttach<Effort | null>;
  read(address: string, before: number, limit: number, context: Context): Promise<SessionPage>;
  image(address: string, entry: number, index: number, context: Context): Promise<SessionPicture>;
  steer(address: string, text: string, request: string, context: Context): Promise<Submitted>;
  wait(address: string, submission: number, context: Context): Promise<Settlement>;
  stop(address: string, context: Context): Promise<void>;
  models(): Promise<AgentModel[]>;
  /** Default model followed by sessions, or null when delegating to an external harness default. */
  readonly defaultModel: FollowAttach<DefaultModel | null>;
  readonly defaultEffort: FollowAttach<Effort | null>;
}

export interface ServedRequests {
  list(address: string, options: { before?: string; limit: number }, context: Context): Promise<RequestPage>;
  inspect(address: string, options: { id?: string; entry?: number }, context: Context): Promise<SessionRequest | null>;
}

export interface ServedTriggers {
  readonly listed: FollowAttach<TriggerSummary[]>;
  readonly onceListed: FollowAttach<OnceTrigger[]>;
  show(name: string): Promise<TriggerDetail>;
  fire(name: string): Promise<Occurrence>;
  cancelOnce(id: string): Promise<void>;
}

export interface ServedProcesses {
  readonly listed: FollowAttach<ProcessSummary[]>;
  output(id: string, lines?: number): Promise<ProcessOutput>;
  kill(id: string): Promise<void>;
}

export interface ServedWatches {
  readonly listed: FollowAttach<WatchSummary[]>;
  cancel(id: string): Promise<void>;
}

/** Read-only view of an agent's home files served to clients. */
export interface ServedHome {
  folder(path: string, context: Context): Promise<HomeEntry[]>;
  context(context: Context): Promise<HomeContext>;
  file(path: string, context: Context): Promise<HomeFile>;
  files(context: Context): Promise<HomeIndex>;
  find(query: string, limit: number | undefined, context: Context): Promise<HomeFound>;
  thumbnail(path: string, context: Context): Promise<HomePicture>;
}

/** What the agent's objects are served from. */
export interface ServedParts {
  sessions: ServedSessions;
  requests: ServedRequests;
  triggers: ServedTriggers;
  processes: ServedProcesses;
  watches: ServedWatches;
  look: Pick<KeptLook, "sigil" | "pigment">;
  home: ServedHome;
  /** External harness configuration, or null for Pi agents. */
  harness: FollowAttach<Harness | null>;
  reload(): Promise<Reloaded>;
  setModel(model: ModelId | null): Promise<Reloaded>;
  switchTrigger(name: string, on: boolean): Promise<TriggerSummary>;
  roster: LiveRoster;
  takingInput(): boolean;
}

/** Image resizer used for home file previews and thumbnails. */
export interface HomePictures {
  preview(bytes: Uint8Array, mediaType: string): Promise<HomePicture | undefined>;
  thumbnail(bytes: Uint8Array, mediaType: string): Promise<HomePicture | undefined>;
}

const EMPTY: SessionPage = { items: [], before: null };

const STOPPING = "Agent is stopping.";

async function answering<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return done(await work());
  } catch (error) {
    if (isRefusal(error)) return refused(error.message);
    throw error;
  }
}

/** Serve home files, serializing image resizing to avoid concurrent peak memory usage. */
export function homeFiles(paths: HomePaths, pictures: HomePictures): ServedHome {
  let preparing: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(context: Context, work: () => Promise<T>): Promise<T> => {
    const made = preparing.then(() => {
      context.abortSignal?.throwIfAborted();
      return work();
    });
    preparing = made.catch(() => undefined);
    return made;
  };
  return {
    folder: async (path) => folderAt(paths, path),
    context: async () => contextIn(paths),
    file: (path, context) => fileAt(paths, path, (bytes, mediaType) => oneAtATime(context, () => pictures.preview(bytes, mediaType))),
    files: (context) => filesIn(paths, context.abortSignal),
    find: (query, limit, context) => linesWith(paths, query, limit, context.abortSignal),
    thumbnail: (path, context) => oneAtATime(context, () => thumbnailAt(paths, path, (bytes, mediaType) => pictures.thumbnail(bytes, mediaType))),
  };
}

export function agentFacet(parts: ServedParts): Facet<Principal> {
  const { sessions, requests, triggers, processes, watches, look, home, roster } = parts;

  const callerNow = async (principal: Principal, signal: AbortSignal | undefined): Promise<Caller> => {
    if (principal.kind === "agent") await roster.known(signal);
    return callerOf(principal, roster.now());
  };

  const allow = async (principal: Principal, permission: Permission, context: Context): Promise<void> =>
    check(await callerNow(principal, context.abortSignal), permission);

  const watching = (principal: Principal): FollowAttach<Refused | null> =>
    follow({
      read: async () => refusalFor(await callerNow(principal, undefined), "watch"),
      watch: (changed) => roster.subscribe(changed),
    });

  return defineFacet<Principal>((host) => {
    host.serve(AgentPresence, () => ({}));

    host.serve(
      Agent,
      (_params, principal, self) => {
        const refusal = self.follow(watching(principal));
        const listed = self.follow(sessions.listed);
        const standing = self.follow(triggers.listed);
        const once = self.follow(triggers.onceListed);
        const procs = self.follow(processes.listed);
        const openWatches = self.follow(watches.listed);
        return {
          refusal,
          sessions: self.derive([refusal, listed], ([no, list]) => (no === null ? list : [])),
          triggers: self.derive([refusal, standing], ([no, list]) => (no === null ? list : [])),
          onceTriggers: self.derive([refusal, once], ([no, list]) => (no === null ? list : [])),
          processes: self.derive([refusal, procs], ([no, list]) => (no === null ? list : [])),
          watches: self.derive([refusal, openWatches], ([no, list]) => (no === null ? list : [])),
          sigil: self.follow(look.sigil),
          pigment: self.follow(look.pigment),
          model: self.derive([refusal, self.follow(sessions.defaultModel)], ([no, model]) => (no === null ? model : null)),
          harness: self.derive([refusal, self.follow(parts.harness)], ([no, harness]) => (no === null ? harness : null)),
          effort: self.derive([refusal, self.follow(sessions.defaultEffort)], ([no, effort]) => (no === null ? effort : null)),
          models: async (ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return sessions.models();
            }),
          trigger: async ({ name }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return triggers.show(name);
            }),
          fire: async ({ name }, ctx) =>
            answering(async () => {
              await allow(principal, "control", ctx);
              if (!parts.takingInput()) refuse(STOPPING);
              return triggers.fire(name);
            }),
          reload: async (ctx) =>
            answering(async () => {
              await allow(principal, "administer", ctx);
              return parts.reload();
            }),
          setModel: async ({ model }, ctx) =>
            answering(async () => {
              await allow(principal, "control", ctx);
              return parts.setModel(model);
            }),
          switchTrigger: async ({ name, on }, ctx) =>
            answering(async () => {
              await allow(principal, "control", ctx);
              return parts.switchTrigger(name, on);
            }),
          processOutput: async ({ id, lines }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return processes.output(id, lines);
            }),
          killProcess: async ({ id }, ctx) =>
            answering(async () => {
              await allow(principal, "control", ctx);
              await processes.kill(id);
              return null;
            }),
          cancelTrigger: async ({ id }, ctx) =>
            answering(async () => {
              await allow(principal, "control", ctx);
              await triggers.cancelOnce(id);
              return null;
            }),
          cancelWatch: async ({ id }, ctx) =>
            answering(async () => {
              await allow(principal, "control", ctx);
              await watches.cancel(id);
              return null;
            }),
          folder: async ({ path }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return home.folder(path, ctx);
            }),
          context: async (ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return home.context(ctx);
            }),
          file: async ({ path }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return home.file(path, ctx);
            }),
          files: async (ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return home.files(ctx);
            }),
          find: async ({ query, limit }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return home.find(query, limit, ctx);
            }),
          thumbnail: async ({ path }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return home.thumbnail(path, ctx);
            }),
        };
      },
      {
        accepts: {
          5: {
            methods: {
              folder: { result: (answer) => (answer.kind === "done" ? done(answer.value.map(({ empty: _empty, ...entry }) => entry)) : answer) },
            },
          },
        },
      },
    );

    host.serve(
      Session,
      ({ session: address }, principal, self) => {
        const allowed = self.follow(watching(principal));
        const derived = sessions.shown(address);
        const shown = self.derive(
          derived.from.map((each) => self.follow(each)),
          (values) => derived.to(values as never),
        );
        const refusal = self.derive([allowed, shown], ([no, view]) => no ?? (view.made ? null : refused(noSessionYet(address))));
        return {
          refusal,
          window: self.derive([refusal, shown], ([no, view]) => (no === null ? view.window : EMPTY)),
          status: self.derive([refusal, shown], ([no, view]) => (no === null ? view.status : null)),
          effort: self.derive([refusal, self.follow(sessions.effortOf(address))], ([no, effort]) => (no === null ? effort : null)),
          read: async ({ before, limit }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return sessions.read(address, before, limit, ctx);
            }),
          steer: async ({ text, request }, ctx) =>
            answering(async () => {
              await allow(principal, "control", ctx);
              if (!parts.takingInput()) refuse(STOPPING);
              return sessions.steer(address, text, request, BACKGROUND_CONTEXT);
            }),
          wait: async ({ submission }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return sessions.wait(address, submission, ctx);
            }),
          stop: async (ctx) =>
            answering(async () => {
              await allow(principal, "control", ctx);
              await sessions.stop(address, BACKGROUND_CONTEXT);
              return null;
            }),
          requests: async ({ before, limit }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return requests.list(address, { ...(before === undefined ? {} : { before }), limit }, ctx);
            }),
          request: async ({ id, entry }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return requests.inspect(
                address,
                { ...(id === undefined ? {} : { id }), ...(entry === undefined ? {} : { entry }) },
                ctx,
              );
            }),
          image: async ({ entry, index }, ctx) =>
            answering(async () => {
              await allow(principal, "watch", ctx);
              return sessions.image(address, entry, index, ctx);
            }),
        };
      },
      { accepts: { 4: {} } },
    );
  });
}
