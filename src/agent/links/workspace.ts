import type { Host } from "@earendil-works/chord";
import type { Context } from "@earendil-works/chord/context";
import type { Watchable } from "@earendil-works/chord/watch";
import {
  contextOf,
  type Principal,
  type Revocation,
  type SharedSkill,
  SharedSkills,
  type SkillPiece,
  valueOf,
  WorkspaceContext,
  type WorkspaceFile,
} from "../../contracts/gateway/index.ts";

/** Live subscriptions to the gateway's workspace context and shared skills. */
export interface LiveWorkspace {
  /** Subscribe to workspace context and shared skills on `host` and watch for updates. */
  follow(host: Host<Principal, Revocation>, context: Context): void;
  /** Release both subscriptions. */
  close(): void;
}

/** Callbacks invoked when gateway-hosted workspace context or shared skills change. */
export interface WorkspaceTakers {
  /** Called with the current workspace context files. */
  context(files: readonly WorkspaceFile[]): void;
  /** Called with the agent's assigned shared skills and a chunk reader for their files. */
  skills(skills: readonly SharedSkill[], read: (piece: SkillPiece, signal: AbortSignal) => Promise<Uint8Array>): void;
}

/**
 * Watch workspace context and shared skills on the gateway once `follow` receives
 * a host, invoking `take` on initial load and on every update. Subscriptions use
 * the agent's gateway link and pause automatically while disconnected. Older
 * gateways that do not serve `SharedSkills` simply never emit skill updates.
 */
export function followWorkspace(take: WorkspaceTakers): LiveWorkspace {
  const held = [
    followHeld<WorkspaceFile[]>((host, context) => {
      const workspace = host.hold(WorkspaceContext, {}, context);
      return { value: workspace.files, take: (files) => take.context(files), release: () => workspace.release() };
    }),
    followHeld<SharedSkill[]>((host, context) => {
      const skills = host.hold(SharedSkills, {}, context);
      const read = async (piece: SkillPiece, signal: AbortSignal): Promise<Uint8Array> => valueOf(await skills.read(piece, contextOf(signal)));
      return { value: skills.skills, take: (list) => take.skills(list, read), release: () => skills.release() };
    }),
  ];
  return {
    follow(host, context) {
      for (const each of held) each.follow(host, context);
    },
    close() {
      for (const each of held) each.close();
    },
  };
}

/** A watched remote state value from the gateway, its update handler, and its release function. */
type Held<T> = { value: Watchable<T>; take(value: T): void; release(): void };

/** Watch a single remote resource returned by `hold` once `follow` provides a host, calling `take` on initial value and updates. */
function followHeld<T>(hold: (host: Host<Principal, Revocation>, context: Context) => Held<T>): LiveWorkspace {
  let currentHost: Host<Principal, Revocation> | undefined;
  let held: Held<T> | undefined;
  let watching: { stop(): unknown } | undefined;
  let closed = false;

  const letGo = (): void => {
    void watching?.stop();
    watching = undefined;
    held?.release();
    held = undefined;
  };

  return {
    follow(host, context) {
      if (closed || currentHost === host) return;
      currentHost = host;
      letGo();
      const holding = hold(host, context);
      held = holding;
      void holding.value.watch(context).then(
        (watch) => {
          if (closed || held !== holding) return void watch.stop();
          watching = watch;
          holding.take(watch.value);
          watch.start(async (call) => {
            if (call.kind === "value" && held === holding) holding.take(call.value);
          });
        },
        () => undefined,
      );
    },
    close() {
      closed = true;
      currentHost = undefined;
      letGo();
    },
  };
}
