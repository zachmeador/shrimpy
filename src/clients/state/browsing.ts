import type { HomeContext, HomeEntry, HomeFile, HomeFound, HomeIndex, HomePicture } from "../../contracts/agent/index.ts";
import type { Answer } from "../../contracts/gateway/index.ts";
import { pause } from "../../lib/retry/index.ts";
import { parseSearchTerms } from "../../lib/text/index.ts";
import type { AgentCalls } from "../network/index.ts";
import type { Fetched, HomeRead } from "./model.ts";
import type { Store } from "./store.ts";

const PAUSE_MS = 250;
const LINKS = 200;

type Ask<T> = (calls: AgentCalls, signal: AbortSignal) => Promise<Answer<T>>;
type AskAgent = <T>(agentId: string, ask: Ask<T>) => Promise<Fetched<T>>;
type Keep<T> = (home: HomeRead, read: Fetched<T>) => HomeRead;

interface Visit {
  readonly agent: string;
  readonly stop: AbortController;
  readonly asking: Set<string>;
  finding: AbortController | undefined;
}

export interface Browsing {
  useHome(agent: string | undefined): void;
  readFolder(path: string): void;
  readContext(): void;
  readFile(path: string): void;
  readIndex(): void;
  findInHome(query: string): void;
  readThumbnail(path: string): void;
  readLinksTo(path: string, name: string): void;
}

const phrasesOf = (name: string): string =>
  name
    .split('"')
    .filter((part) => part.trim() !== "")
    .map((part) => `"${part}"`)
    .join(" ");

export function createBrowsing(store: Store, askAgent: AskAgent): Browsing {
  let visit: Visit | undefined;

  async function read<T>(home: Visit, ask: Ask<T>, keep: Keep<T>, stop = home.stop.signal): Promise<void> {
    const answer = await askAgent(home.agent, (calls, signal) => ask(calls, AbortSignal.any([signal, stop])));
    if (!stop.aborted) store.set({ home: keep(store.model().home, answer) });
  }

  function once<T>(home: Visit, key: string, ask: Ask<T>, keep: Keep<T>): void {
    if (home.asking.has(key)) return;
    home.asking.add(key);
    void read(home, ask, keep).finally(() => home.asking.delete(key));
  }

  return {
    useHome(agent) {
      if (visit?.agent === agent) return;
      visit?.stop.abort();
      visit = agent === undefined ? undefined : { agent, stop: new AbortController(), asking: new Set(), finding: undefined };
    },
    readFolder(path) {
      const keep: Keep<HomeEntry[]> = (home, entries) => ({ ...home, folders: { ...home.folders, [path]: entries } });
      if (visit !== undefined) once(visit, `folder ${path}`, (calls, signal) => calls.folder(path, signal), keep);
    },
    readContext() {
      const keep: Keep<HomeContext> = (home, context) => ({ ...home, context });
      if (visit !== undefined) once(visit, "context", (calls, signal) => calls.context(signal), keep);
    },
    readFile(path) {
      const keep: Keep<HomeFile> = (home, file) => ({ ...home, files: { ...home.files, [path]: file } });
      if (visit !== undefined) once(visit, `file ${path}`, (calls, signal) => calls.file(path, signal), keep);
    },
    readIndex() {
      const keep: Keep<HomeIndex> = (home, index) => ({ ...home, index });
      if (visit !== undefined) void read(visit, (calls, signal) => calls.files(signal), keep);
    },
    findInHome(query) {
      visit?.finding?.abort();
      const { home } = store.model();
      if (parseSearchTerms(query).length === 0) {
        store.set({ home: { ...home, found: query === "" ? undefined : { query, read: undefined } } });
        return;
      }
      store.set({ home: { ...home, found: { query, read: home.found?.read } } });
      const at = visit;
      if (at === undefined) return;
      const finding = new AbortController();
      at.finding = finding;
      const stop = AbortSignal.any([at.stop.signal, finding.signal]);
      const keep: Keep<HomeFound> = (now, found) => ({ ...now, found: { query, read: found } });
      void pause(PAUSE_MS, stop).then(() => {
        if (!stop.aborted) void read(at, (calls, signal) => calls.find(query, undefined, signal), keep, stop);
      });
    },
    readThumbnail(path) {
      const at = visit;
      const made = store.model().home.thumbnails[path];
      if (at === undefined || (made !== undefined && "value" in made)) return;
      const keep: Keep<HomePicture> = (home, picture) => ({ ...home, thumbnails: { ...home.thumbnails, [path]: picture } });
      once(at, `thumbnail ${path}`, (calls, signal) => calls.thumbnail(path, signal), keep);
    },
    readLinksTo(path, name) {
      const keep: Keep<HomeFound> = (home, found) => ({ ...home, links: { ...home.links, [path]: found } });
      if (visit !== undefined) void read(visit, (calls, signal) => calls.find(phrasesOf(name), LINKS, signal), keep);
    },
  };
}
