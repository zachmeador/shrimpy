import { statSync } from "node:fs";
import { join as joinPath, resolve } from "node:path";
import { type Harness, HARNESS_WAKE_POLICY, NO_TRIGGERS_ON_HARNESS, READS_ITS_CONFIG } from "../contracts/agent/index.ts";
import type { Thread } from "../contracts/chat/index.ts";
import { type LoadedHome, loadHome, takeOwnerLock } from "../contracts/agent/node.ts";
import { createLiveRoster } from "../contracts/gateway/index.ts";
import { asError } from "../lib/errors/index.ts";
import { followFiles } from "../lib/files/node.ts";
import { follow } from "../lib/follow/index.ts";
import { createListeners } from "../lib/listeners/index.ts";
import { refuse } from "../lib/refusal/index.ts";
import { createDelivery, createWakes } from "./chat/index.ts";
import { type ChatToolsOptions, thread } from "./chat-tools/index.ts";
import {
  agyDriver,
  claudeDriver,
  createRunner,
  harnessAdmissions,
  harnessServed,
  MODEL_FIXED,
  openHarnessStore,
  type Runner,
  serveTools,
  type Settings,
} from "./harness/index.ts";
import { homePaths, type KeptFiles, keptFiles } from "./home/index.ts";
import { shellWithShrimpy } from "./host/index.ts";
import type { RunningAgent } from "./index.ts";
import { type Joined, join, type JoinOptions } from "./join.ts";
import { followGateway } from "./links/index.ts";
import { keepLook } from "./look.ts";
import { untilRenamed } from "./renamed.ts";
import { agentFacet } from "./served.ts";
import { startServer } from "./server.ts";
import { stopper } from "./stop.ts";

/** Number of recent thread messages loaded when recovering from a lost harness session. */
const CATCH_UP_MESSAGES = 20;

export interface HarnessAgentOptions {
  home: string;
  /** Command and arguments for invoking this `shrimpy` binary (exposed on PATH and used for gateway-triggered updates). */
  shrimpy?: readonly string[];
  join?: JoinOptions;
  onReport?: (error: unknown) => void;
  lookEveryMs?: number;
}

const settingsOf = (loaded: LoadedHome): Settings => {
  if (loaded.harness === undefined) throw new Error(`Agent at ${loaded.paths.root} is configured for Pi, not an external harness.`);
  return { harness: loaded.harness, model: loaded.model?.id, effort: loaded.effort, env: loaded.env };
};

const harnessOf = ({ harness }: Settings): Harness => ({ kind: harness.kind, permissions: harness.permissions, cwd: harness.cwd });

/**
 * Start an external-harness agent with the standard agent network shell (home
 * socket, gateway and chat link, client RPC facets, and shutdown sequence),
 * backed by per-turn harness invocations. Automatically reloads `agent.json` on change.
 */
export async function startHarnessAgent(options: HarnessAgentOptions): Promise<RunningAgent> {
  const report = (error: unknown): void => (options.onReport === undefined ? console.error(asError(error).message) : options.onReport(error));
  const lock = takeOwnerLock(options.home);
  const closing: (() => Promise<void> | void)[] = [() => lock.release()];
  const closeAll = async (): Promise<void> => {
    for (const close of closing.reverse()) await close();
  };
  try {
    const loaded = loadHome(options.home);
    const paths = homePaths(loaded.paths.root);
    let settings = settingsOf(loaded);
    const settingsChanged = createListeners<undefined>(report);
    const onSettings = (changed: () => void): (() => void) => settingsChanged.add(() => changed());
    const look = keepLook(report);
    look.take({ sigil: loaded.sigil ?? null, pigment: loaded.pigment ?? null });
    const wakes = createWakes(loaded.wake ?? {}, HARNESS_WAKE_POLICY);

    const store = openHarnessStore(joinPath(paths.state, "harness.sqlite"), paths.root, report);
    closing.push(() => store.close());
    const attachments = joinPath(paths.state, "attachments");
    const files = absolute(paths.root, keptFiles({ ...paths, attachments }));
    const roster = createLiveRoster(report);
    const members = () => roster.now()?.members;
    const network: { joined?: Joined; close?: RunningAgent["close"] } = {};
    const messageLimit = options.join?.messageLimit === undefined ? {} : { messageLimit: options.join.messageLimit };
    const chatTools: Omit<ChatToolsOptions, "home"> = { recordsId: store.recordsId, chat: () => network.joined?.chat(), roster: members, files, ...messageLimit };
    const tools = await serveTools({ home: paths.root, chat: chatTools, store, onError: report });
    closing.push(() => tools.close());
    const delivery = createDelivery({ recordsId: store.recordsId, onError: report, ...messageLimit });

    const runner: Runner = await createRunner({
      name: loaded.name,
      store,
      drivers: { claude: claudeDriver, agy: agyDriver },
      tools,
      delivery,
      settings: () => settings,
      env: { ...process.env, ...(options.shrimpy === undefined ? {} : shellWithShrimpy(paths.root, options.shrimpy)) },
      folders: [attachments],
      async catchUp(threadId, before, signal) {
        const channelId = store.thread(threadId)?.channelId ?? "";
        const call = {
          current: { threadId, channelId },
          requestId: (kind: string) => `${kind}-${store.recordsId}-${threadId}`,
          once: (_name: string, make: () => Promise<Thread>) => make(),
          aborted: signal,
        };
        const read = await thread({ ...chatTools, home: settings.harness.cwd }, call, { action: "read", thread: threadId, limit: CATCH_UP_MESSAGES, before }, async () => undefined);
        if (read.kind !== "answer") throw new Error(read.text);
        return read.text;
      },
      onError: report,
    });
    closing.push(() => runner.close());

    const following = followFiles({
      ...(options.lookEveryMs === undefined ? {} : { everyMs: options.lookEveryMs }),
      look: async () => {
        const found = statSync(paths.config, { throwIfNoEntry: false });
        return found === undefined ? "" : `${String(found.mtimeMs)}:${String(found.size)}`;
      },
      read: async () => {
        const now = loadHome(paths.root);
        settings = settingsOf(now);
        look.take({ sigil: now.sigil ?? null, pigment: now.pigment ?? null });
        if (now.wake !== undefined) wakes.replace(now.wake);
        settingsChanged.notify(undefined);
      },
      onError: report,
    });
    closing.push(() => following.close());
    await following.reload();

    const admissions = harnessAdmissions(store, runner, () => settings, onSettings);
    const served = harnessServed(store, runner, () => settings, onSettings);
    let takingInput = true;
    const facet = agentFacet({
      ...served,
      look,
      harness: follow({ read: () => harnessOf(settings), watch: onSettings }),
      reload: () => refuse(READS_ITS_CONFIG),
      setModel: () => refuse(MODEL_FIXED),
      switchTrigger: () => refuse(NO_TRIGGERS_ON_HARNESS),
      roster,
      takingInput: () => takingInput,
    });
    const server = await startServer({ home: paths.root, name: loaded.name, facet, onError: report });
    closing.push(() => server.close());

    let stoppedForRemoval = (): void => undefined;
    const removed = new Promise<void>((resolveRemoved) => {
      stoppedForRemoval = resolveRemoved;
    });
    const joined = join(
      {
        name: loaded.name,
        home: paths.root,
        facet,
        roster,
        admissions,
        wakes,
        working: admissions,
        delivery,
        files,
        ...(options.shrimpy === undefined ? {} : { follow: whenIdle(runner, followGateway(options.shrimpy, (line) => report(new Error(line)))) }),
        onRemoved() {
          void (network.close?.({ now: true }) ?? Promise.resolve()).catch(report).finally(stoppedForRemoval);
        },
        onError: report,
      },
      options.join ?? {},
    );
    network.joined = joined;
    runner.wake();

    const close = stopper({
      host: {
        settle: (signal) => runner.settle(signal),
        async close() {
          await runner.close();
          await tools.close();
          store.close();
          lock.release();
        },
      },
      server,
      joined,
      following,
      refuseInput: () => {
        takingInput = false;
      },
    });
    network.close = close;
    const renamed = untilRenamed(loaded.name, roster, async () => {
      while (runner.running().size > 0) await runner.settle(new AbortController().signal);
    });
    return { endpoint: server.endpoint, close, removed, renamed };
  } catch (error) {
    await closeAll().catch(() => undefined);
    throw error;
  }
}

/** Defer gateway-triggered updates until all running turns finish so active harness work is not interrupted. */
function whenIdle(runner: Runner, follow: (version: string) => void): (version: string) => void {
  let waiting: string | undefined;
  runner.onChange(() => {
    if (waiting === undefined || runner.running().size > 0) return;
    const version = waiting;
    waiting = undefined;
    follow(version);
  });
  return (version) => {
    if (runner.running().size === 0) follow(version);
    else waiting = version;
  };
}

/** Wrap `KeptFiles` to return absolute paths because external harnesses run in their own working directory. */
function absolute(root: string, kept: KeptFiles): KeptFiles {
  const at = (path: string | undefined): string | undefined => (path === undefined ? undefined : resolve(root, path));
  return {
    whereIs: (id) => at(kept.whereIs(id)),
    keep: (file, sentAt, bytes) => resolve(root, kept.keep(file, sentAt, bytes)),
  };
}
