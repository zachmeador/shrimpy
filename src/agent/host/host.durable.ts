import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import { createRegistry, defineExtension, type Extension, Harness, type HarnessSettings } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createEditTool, createReadTool, createWriteTool, type ImageProcessor } from "@earendil-works/pi-durable/tools";
import type { AgentEnv } from "../../contracts/agent/index.ts";
import { takeOwnerLock } from "../../contracts/agent/node.ts";
import { homePaths } from "../home/index.ts";
import { type Shell, shellOnPath, shellWithShrimpy } from "./launcher.ts";
import { openPictures, type Pictures } from "./pictures.durable.ts";
import { atSupportedLevels } from "./reasoning.ts";
import { AGENT_STORAGE, prepareStorage } from "./storage.ts";

export interface HostOptions {
  home: string;
  /** The model runtime, with its providers and credentials already set up. */
  models: Models;
  /**
   * The program and arguments that run Shrimpy, such as node and the path of the
   * command's entry point. With it, the agent's shell finds `shrimpy` and runs that,
   * and the agent follows its gateway to a newer release by running `shrimpy update` with it.
   */
  shrimpy?: readonly string[];
  /** Non-fatal failures the engine reports while it works. */
  onReport?: (error: unknown) => void;
  images?: ImageProcessor;
}

/** The one process that owns a home: its lock, its storage and its engine. */
export interface Host {
  readonly home: string;
  readonly harness: Harness;
  /** Pictures from the home as a model is shown them. */
  readonly pictures: Pictures;
  /** Environment additions for shell commands: the variables `setEnv` was last given, and PATH with the `shrimpy` launcher. */
  shellEnv(): NodeJS.ProcessEnv;
  /** Set the variables `agent.json` adds to the environment of shell commands. They apply from the next command. */
  setEnv(env: AgentEnv): void;
  readonly commandShell: Shell;
  /**
   * Install extensions in the engine's registry, after the ones it has, in
   * order; every session uses all of them. Nothing runs until `resume()`.
   */
  install(...extensions: readonly Extension[]): void;
  /** Continue the work a last run left unfinished, and let new work run. Call it once the sessions follow the home. */
  resume(): void;
  /** Wait until no session has work running, or until `signal` aborts. */
  settle(signal: AbortSignal): Promise<void>;
  /** Pause whatever is running, in a way the next start resumes, and release the home. */
  close(): Promise<void>;
}

const context = BACKGROUND_CONTEXT;

const HOST_SETTINGS: HarnessSettings = {
  followUpMode: "all",
  steeringMode: "all",
  afterFailedRun: "withdraw",
};

/**
 * Pi's stock file tools (`read`, `write`, `edit`), without Pi's built-in `bash`
 * which Shrimpy replaces, with `read` fitting a picture to what a model takes.
 */
const fileTools = (pictures: Pictures) =>
  defineExtension({
    name: "file-tools",
    tools: [
      createReadTool({ images: pictures.processor }),
      { ...createWriteTool(), executionMode: "sequential" },
      { ...createEditTool(), executionMode: "sequential" },
    ],
  });

/**
 * Take ownership of a home and open its storage and engine, with Pi's file
 * tools (`read`, `write`, `edit`) installed.
 */
export async function openHost(options: HostOptions): Promise<Host> {
  const { home } = options;
  const { database } = homePaths(home);
  const lock = takeOwnerLock(home);
  try {
    prepareStorage(database, AGENT_STORAGE);
    const shell = options.shrimpy === undefined ? undefined : shellWithShrimpy(home, options.shrimpy);
    const commandShell = shellOnPath(shell?.PATH ?? process.env.PATH);
    let env: AgentEnv = {};
    const shellEnv = (): NodeJS.ProcessEnv => ({ ...env, ...shell });
    const registry = createRegistry();
    const pictures = openPictures(home, options.images ?? (await createNodePhotonImages()));
    registry.install(fileTools(pictures));
    const harness = await Harness.open(
      await openNodeSqliteStorage(database),
      {
        models: atSupportedLevels(options.models),
        registry,
        settings: HOST_SETTINGS,
        env: () => new NodeExecutionEnv({ cwd: home, shellEnv: shellEnv(), shellPath: commandShell.path }),
        onReport: options.onReport ?? reportToStderr,
      },
      context,
    );
    return {
      home,
      harness,
      pictures,
      shellEnv,
      setEnv(now) {
        env = now;
      },
      commandShell,
      install(...extensions) {
        for (const extension of extensions) registry.install(extension);
      },
      resume: () => harness.resume(),
      async settle(signal) {
        try {
          await harness.waitForIdle(withAbortSignal(signal, context));
        } catch (error) {
          if (!signal.aborted) throw error;
        }
      },
      async close() {
        await harness.close(context);
        lock.release();
      },
    };
  } catch (error) {
    lock.release();
    throw error;
  }
}

function reportToStderr(error: unknown): void {
  console.error(error);
}
