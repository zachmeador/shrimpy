import { constant, defineFacet, type Facet } from "@earendil-works/chord";
import { Agent, type DefaultModel, type Effort, type Harness, type HomeEntry, type HomeFound, type HomePicture } from "../../../contracts/agent/index.ts";
import { done, type Principal, refused } from "../../../contracts/gateway/index.ts";

/** The entries of a folder of a home, by name: a file where the name has a dot, an empty folder where it ends in "/", and otherwise a folder with something in it. */
export const homeEntries = (...names: string[]): HomeEntry[] =>
  names.map((name) => {
    const file = name.includes(".");
    return { name: name.replace(/\/$/, ""), kind: file ? "file" : "folder", size: file ? 40 : null, empty: name.endsWith("/") };
  });

export interface HomeServing {
  find?(query: string, signal: AbortSignal | undefined): Promise<HomeFound>;
  thumbnail?(path: string, signal: AbortSignal | undefined): Promise<HomePicture>;
  model?: DefaultModel;
  harness?: Harness;
  effort?: Effort;
}

const NOT_SERVED = "This agent serves no such thing.";

export const servingHome = (home: HomeServing): Facet<Principal> =>
  defineFacet<Principal>((host) =>
    host.serve(Agent, () => ({
      refusal: constant(null),
      sessions: constant([]),
      triggers: constant([]),
      onceTriggers: constant([]),
      processes: constant([]),
      watches: constant([]),
      sigil: constant(null),
      pigment: constant(null),
      model: constant(home.model ?? null),
      harness: constant(home.harness ?? null),
      effort: constant(home.effort ?? null),
      models: async () => refused(NOT_SERVED),
      trigger: async () => refused(NOT_SERVED),
      fire: async () => refused(NOT_SERVED),
      reload: async () => refused(NOT_SERVED),
      setModel: async () => refused(NOT_SERVED),
      switchTrigger: async () => refused(NOT_SERVED),
      processOutput: async () => refused(NOT_SERVED),
      killProcess: async () => refused(NOT_SERVED),
      cancelTrigger: async () => refused(NOT_SERVED),
      cancelWatch: async () => refused(NOT_SERVED),
      folder: async () => refused(NOT_SERVED),
      context: async () => refused(NOT_SERVED),
      file: async () => refused(NOT_SERVED),
      files: async () => refused(NOT_SERVED),
      find: async ({ query }, ctx) => (home.find === undefined ? refused(NOT_SERVED) : done(await home.find(query, ctx.abortSignal))),
      thumbnail: async ({ path }, ctx) => (home.thumbnail === undefined ? refused(NOT_SERVED) : done(await home.thumbnail(path, ctx.abortSignal))),
    })),
  );
