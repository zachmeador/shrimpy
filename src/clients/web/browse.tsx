import type { ComponentChild } from "preact";
import { useEffect } from "preact/hooks";
import { type ClientState, draftKey, type Model, type Place } from "../state/index.ts";
import { CONTEXT, docLevel, filesLevel, type HomeOrder, type LevelOptions, linkName } from "../view/index.ts";
import type { Route } from "./address.ts";
import { DocView, PictureViewer } from "./doc.tsx";
import { FilesTab } from "./home.tsx";

export type FolderSort = "name" | "changed";

/** Where in a file it is opened: at a heading, or at the words it was found by, which are in `line`. */
export interface Seek {
  found?: readonly string[] | undefined;
  line?: number | undefined;
  heading?: string | undefined;
}

export interface OpenFile {
  path: string;
  source: boolean;
  /** Where it was opened at. Opening it again makes a new one, so the page scrolls there again. */
  seek: Seek;
  picture: string | undefined;
  sort: FolderSort;
}

export interface Home {
  agent: string | undefined;
  folders: ReadonlySet<string>;
  query: string;
  order: HomeOrder;
  file: OpenFile | undefined;
}

export const NO_HOME: Home = { agent: undefined, folders: new Set(), query: "", order: "tree", file: undefined };

/** The folders a file is in, from the home's top down: "a", then "a/b", for "a/b/c.md". */
const foldersOf = (path: string): string[] =>
  path
    .split("/")
    .slice(0, -1)
    .map((_, at, parts) => parts.slice(0, at + 1).join("/"));

export function homeAt(route: Route, before: Home, seek: Seek | undefined): Home {
  const agent = route.kind === "list" && route.list.kind === "agent" ? route.list.id : before.agent;
  const path = route.kind === "list" && route.shown?.kind === "file" ? route.shown.path : undefined;
  const kept = agent === before.agent ? before : { ...NO_HOME, agent, order: before.order };
  if (path === undefined) return { ...kept, file: undefined };
  const again = kept.file?.path === path && seek === undefined;
  return {
    ...kept,
    folders: new Set([...kept.folders, ...foldersOf(path)]),
    file: again
      ? kept.file
      : { path, source: false, seek: seek ?? {}, picture: undefined, sort: kept.file?.sort ?? "name" },
  };
}

interface HomeProps {
  state: ClientState;
  model: Model;
  at: LevelOptions;
  home: Home;
  change: (change: (before: Home) => Home) => void;
  list: Place | undefined;
  reached: boolean;
  fileInFront: boolean;
  tabOnShow: boolean;
  go: (route: Route, seek?: Seek) => void;
  drafts: Map<string, string>;
}

interface PaneProps {
  notes: string[];
  retry: string | undefined;
  startable: boolean;
  backLabel: string;
  back: () => void;
  page: () => void;
}

export function useHome({ state, model, at, home, change, list, reached, fileInFront, tabOnShow, go, drafts }: HomeProps) {
  const agent = list?.kind === "agent" ? list.id : undefined;
  const ours = home.agent === agent;
  const file = fileInFront && agent !== undefined ? home.file : undefined;
  const doc = file === undefined ? undefined : docLevel(model, file.path, { ...at, sort: file.sort, found: file.seek.found ?? [] });
  const folders = ours ? home.folders : NO_HOME.folders;
  const query = ours ? home.query : "";
  const files = tabOnShow ? filesLevel(model, { ...at, query, opened: folders }) : undefined;

  const open = (owner: string, path: string, seek: Seek = {}): void => go({ kind: "list", list: { kind: "agent", id: owner }, tab: "files", shown: { kind: "file", path } }, seek);
  const startAbout = (path: string): void => {
    if (agent === undefined) return;
    const place: Place = { kind: "agent", id: agent };
    drafts.set(draftKey({ place, thread: undefined }), path === "" ? "" : `${path} `);
    go({ kind: "list", list: place, tab: "chat", shown: { kind: "thread", thread: undefined, view: false } });
    state.startThread(place);
  };
  const ownTab = (before: Home): Home => (before.agent === agent ? before : { ...NO_HOME, agent, order: before.order, file: before.file });
  /** Open a folder of the agent's home in place, reading what is in it, or shut it. */
  const toggleFolder = (path: string): void => {
    const next = new Set(folders);
    if (!next.delete(path)) {
      next.add(path);
      state.readFolder(path);
    }
    change((before) => ({ ...ownTab(before), folders: next }));
  };
  const type = (typed: string): void => {
    change((before) => ({ ...ownTab(before), query: typed }));
    state.findInHome(typed);
  };
  const changeFile = (changed: (before: OpenFile) => OpenFile): void => change((before) => (before.file === undefined ? before : { ...before, file: changed(before.file) }));

  const filesShown = files?.running === true;
  const treeRead = filesShown ? ["", ...folders].join("\n") : undefined;
  useEffect(() => {
    if (treeRead === undefined) return;
    for (const path of treeRead.split("\n")) state.readFolder(path);
    state.readContext();
  }, [state, treeRead, agent, reached]);

  const wantsIndex = filesShown || doc !== undefined;
  useEffect(() => {
    const { index } = state.model().home;
    if (wantsIndex && (index === undefined || "problem" in index)) state.readIndex();
  }, [state, wantsIndex, agent, reached]);

  const { found } = model.home;
  const findAgain = filesShown && query !== "" && (found === undefined || (found.read !== undefined && "problem" in found.read));
  useEffect(() => {
    if (findAgain) state.findInHome(query);
  }, [state, findAgain, agent, reached]);

  const path = file?.path;
  useEffect(() => {
    if (path === undefined) return;
    if (path.startsWith(CONTEXT)) state.readContext();
    if (path !== CONTEXT && (path === "" || path.endsWith("/"))) state.readFolder(path.replace(/\/$/, ""));
  }, [state, path, agent, reached]);

  const reads = JSON.stringify(doc?.reads ?? []);
  useEffect(() => {
    for (const each of doc?.reads ?? []) {
      state.readFile(each);
      state.readLinksTo(each, linkName(each));
    }
  }, [state, reads, agent, reached]);

  const needs = doc === undefined ? "" : JSON.stringify(doc.needs);
  useEffect(() => {
    if (doc === undefined) return;
    for (const each of doc.needs.files) state.readFile(each);
    for (const each of doc.needs.thumbnails) state.readThumbnail(each);
  }, [state, needs, agent, reached]);

  const tab = (notes: string[], retry: string | undefined): ComponentChild =>
    files === undefined || agent === undefined ? undefined : (
      <FilesTab
        files={{ ...files, notes }}
        order={home.order}
        current={doc === undefined || file === undefined ? [] : [doc.path, file.path]}
        retry={retry}
        type={type}
        setOrder={(order) => change((before) => ({ ...before, order }))}
        toggle={toggleFolder}
        open={(opened, seek) => open(agent, opened, seek)}
      />
    );

  const pane = ({ notes, retry, startable, backLabel, back, page }: PaneProps): ComponentChild =>
    doc === undefined || file === undefined ? undefined : (
      <DocView
        key={`${agent ?? ""}\n${doc.path}`}
        state={state}
        doc={{ ...doc, notes }}
        file={file}
        startable={startable}
        retry={retry}
        backLabel={backLabel}
        back={back}
        page={page}
        start={() => startAbout(doc.path)}
        open={(opened, heading) => open(doc.agent, opened, { heading })}
        view={(picture) => changeFile((before) => ({ ...before, picture }))}
        setSort={(sort) => changeFile((before) => ({ ...before, sort }))}
        toggleSource={() => changeFile((before) => ({ ...before, source: !before.source }))}
      />
    );

  const viewer =
    doc === undefined || file?.picture === undefined ? undefined : (
      <PictureViewer
        state={state}
        path={file.picture}
        pictures={doc.pictures}
        go={(picture) => changeFile((before) => ({ ...before, picture }))}
        close={() => changeFile((before) => ({ ...before, picture: undefined }))}
      />
    );

  return { doc, open, startAbout, tab, pane, viewer };
}
