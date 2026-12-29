import { matchesKey } from "@earendil-works/pi-tui";
import type { ClientState } from "../../state/index.ts";
import { type AgentTab, CONTEXT, linkName } from "../../view/index.ts";
import { type DocLines, type DocTarget, placeIn } from "./doc.ts";
import { type Field, keyInField } from "./field.ts";
import { turnsOver } from "./page.ts";
import { type FilesRow, filesRows, type Frame, type Home, type Level, type OpenFile, openPaths, pageShown, type Seek } from "./screen.ts";

export interface HomeHost {
  go(level: Level): void;
  update(): void;
  openPage(): void;
  setTab(tab: AgentTab): void;
  back(): void;
  laid(): DocLines | undefined;
  drawn(): DocLines | undefined;
  /** The first line of the page on show. */
  top(): number;
  scroll(line: number, where: "shown" | "third" | "top"): void;
}

const earlier = ({ trail: _trail, ...file }: OpenFile): Omit<OpenFile, "trail"> => ({ ...file, seek: undefined, held: undefined });

/** Where a file is opened: at the words it was found by, or at its start. */
const opening = ({ found }: Pick<OpenFile, "found">): Seek => (found.length > 0 ? "found" : { heading: undefined });

export const homeAtStart = (): Home => ({ opened: new Set(), field: { text: "", at: 0 }, recent: false, sort: "name", file: undefined });

export class HomeKeys {
  readonly #frame: Frame;
  readonly #state: ClientState;
  readonly #host: HomeHost;
  #foundFirst = false;
  #treeRead: string | undefined;
  #indexRead: string | undefined;
  #fileRead: string | undefined;
  #readsRead: string | undefined;
  #needsRead: string | undefined;
  #contextAt: string | undefined;
  #reach: string | undefined;

  constructor(frame: Frame, state: ClientState, host: HomeHost) {
    this.#frame = frame;
    this.#state = state;
    this.#host = host;
  }

  reset(): void {
    Object.assign(this.#frame.home, homeAtStart());
    this.#foundFirst = false;
  }

  close(): void {
    this.#frame.home.file = undefined;
  }

  open(path: string, how: { push?: boolean; found?: readonly string[]; line?: number; heading?: string } = {}): boolean {
    const frame = this.#frame;
    if (frame.model.open.list?.kind !== "agent") return false;
    if (frame.model.open.item !== undefined) this.#state.closeItem();
    const { home } = frame;
    const before = home.file;
    const found = how.found ?? [];
    home.file = {
      path,
      trail: how.push === true && before !== undefined ? [...before.trail, earlier(before)] : [],
      found,
      line: how.line,
      source: false,
      folds: new Set(),
      chosen: undefined,
      seek: how.heading === undefined ? opening({ found }) : { heading: how.heading },
      held: undefined,
    };
    const parts = path.split("/").slice(0, -1);
    parts.forEach((_, at) => home.opened.add(parts.slice(0, at + 1).join("/")));
    frame.tab = "files";
    return true;
  }

  openRow(row: FilesRow): void {
    const { home, chosen } = this.#frame;
    chosen.list = row.key;
    this.#foundFirst = false;
    if (row.kind === "page") this.#host.openPage();
    else if (row.kind === "recent") {
      home.recent = !home.recent;
      this.#host.go("list");
    } else if (row.kind === "folder" && (!row.open || home.file?.path !== `${row.path}/`)) {
      home.opened.add(row.path);
      this.open(`${row.path}/`);
      this.#host.go("list");
    } else if (row.kind === "folder") this.#host.go("item");
    else if (this.open(row.path, { found: row.found, ...(row.line === undefined ? {} : { line: row.line }) })) this.#host.go("item");
  }

  toggleFolder(path: string): void {
    const { opened } = this.#frame.home;
    if (!opened.delete(path)) opened.add(path);
    this.#host.update();
  }

  clear(): boolean {
    if (this.#frame.home.field.text === "") return false;
    this.#find({ text: "", at: 0 });
    return true;
  }

  #find(field: Field): void {
    const { home, chosen } = this.#frame;
    const typed = field.text !== home.field.text;
    home.field = field;
    if (typed) {
      chosen.list = undefined;
      this.#foundFirst = field.text.trim() !== "";
      this.#state.findInHome(field.text);
    }
    this.#host.update();
  }

  onTab(data: string): void {
    const frame = this.#frame;
    const typing = frame.levels.files?.running === true;
    const rows = filesRows(frame);
    const at = Math.max(0, rows.findIndex((each) => each.key === frame.chosen.list));
    const row = rows[at];
    if (matchesKey(data, "up") || matchesKey(data, "down")) {
      this.#foundFirst = false;
      frame.chosen.list = rows[Math.max(0, Math.min(rows.length - 1, at + (matchesKey(data, "up") ? -1 : 1)))]?.key;
      this.#host.update();
      return;
    }
    if (matchesKey(data, "tab")) {
      this.#host.setTab("chat");
      return;
    }
    const keyed = matchesKey(data, "enter")
      ? "end"
      : typing
        ? keyInField(frame.home.field, data)
        : matchesKey(data, "left")
          ? "start"
          : matchesKey(data, "right")
            ? "end"
            : undefined;
    if (keyed === "end") {
      if (row !== undefined) this.openRow(row);
    } else if (keyed === "start") {
      if (row?.kind === "folder" && row.open) this.toggleFolder(row.path);
      else this.#host.back();
    } else if (keyed !== undefined) this.#find(keyed);
  }

  chooseRow(): void {
    const frame = this.#frame;
    const rows = filesRows(frame);
    const open = openPaths(frame);
    const seat = rows.find((each) => "path" in each && !each.key.startsWith("recent") && (open.includes(each.path) || open.includes(`${each.path}/`)));
    if (this.#foundFirst && rows.length > 1) {
      this.#foundFirst = false;
      frame.chosen.list = rows[1]?.key;
    }
    if (!rows.some((each) => each.key === frame.chosen.list))
      frame.chosen.list = ((frame.levels.files?.terms.length ?? 0) > 0 ? rows[1] : (seat ?? rows[1]))?.key ?? rows[0]?.key;
  }

  chooseTarget(targets: readonly DocTarget[]): void {
    const { home } = this.#frame;
    const file = home.file;
    if (file !== undefined && !targets.some((each) => each.key === file.chosen)) home.file = { ...file, chosen: (targets.find((each) => each.kind !== "sort") ?? targets[0])?.key };
  }

  onFile(data: string): boolean {
    if (matchesKey(data, "left")) return this.back();
    if (matchesKey(data, "tab")) return this.turnOver();
    const { home } = this.#frame;
    const file = home.file;
    const targets = this.#host.laid()?.targets ?? [];
    if (file === undefined || targets.length === 0) return false;
    const at = Math.max(0, targets.findIndex((each) => each.key === file.chosen));
    if (matchesKey(data, "up") || matchesKey(data, "down")) {
      home.file = { ...file, chosen: targets[Math.max(0, Math.min(targets.length - 1, at + (matchesKey(data, "up") ? -1 : 1)))]?.key, seek: "chosen" };
      this.#host.update();
      return true;
    }
    if (!matchesKey(data, "right") && !matchesKey(data, "enter")) return false;
    const target = targets[at];
    if (target !== undefined) this.openTarget(target);
    return true;
  }

  openTarget(target: DocTarget): void {
    const { home } = this.#frame;
    const file = home.file;
    if (file === undefined) return;
    home.file = { ...file, chosen: target.key };
    switch (target.kind) {
      case "details": {
        const folds = new Set(file.folds);
        if (!folds.delete(target.key)) folds.add(target.key);
        home.file = { ...home.file, folds };
        this.#host.go("item");
        return;
      }
      case "link":
        if (target.path === file.path) {
          home.file = { ...home.file, seek: { heading: target.heading } };
          this.#host.update();
        } else if (this.open(target.path, { push: true, ...(target.heading === undefined ? {} : { heading: target.heading }) })) this.#host.go("item");
        return;
      case "row":
        if (this.open(target.path, { push: true })) this.#host.go("item");
        return;
      case "sort":
        home.sort = target.sort;
        this.#host.go("item");
        return;
    }
  }

  back(): boolean {
    const frame = this.#frame;
    const file = frame.home.file;
    if (frame.front !== "item" || !pageShown(frame.model) || file === undefined) return false;
    const before = file.trail.at(-1);
    if (before !== undefined) {
      frame.home.file = { ...before, found: [], line: undefined, source: false, seek: "chosen", trail: file.trail.slice(0, -1) };
      this.#host.update();
    } else {
      frame.tab = "files";
      frame.chosen.list = undefined;
      this.#host.go("list");
    }
    return true;
  }

  turnOver(): boolean {
    const frame = this.#frame;
    const file = frame.home.file;
    if (!pageShown(frame.model) || frame.levels.doc === undefined || file === undefined) return false;
    if (turnsOver(frame)) {
      const path = this.#fileOnShow() ?? file.path;
      const on = path === file.path ? file : { ...file, path, found: [], line: undefined };
      frame.home.file = { ...on, source: !file.source, seek: opening(on) };
      this.#host.update();
    }
    return true;
  }

  /** The file at the top of the page of `context/`, where the page stays when it is turned over. */
  #fileOnShow(): string | undefined {
    const top = this.#host.top();
    const starts = this.#host.laid()?.headings;
    return this.#frame.levels.doc?.context?.files.findLast(({ path }) => (starts?.get(placeIn(path)) ?? Infinity) <= top + 1)?.path;
  }

  about(): string | undefined {
    const { model, levels, tab } = this.#frame;
    return tab === "files" && pageShown(model) ? levels.doc?.path : undefined;
  }

  read(listKey: string | undefined, docOn: boolean): void {
    const { model, levels, home } = this.#frame;
    const { files, doc } = levels;
    const list = model.open.list;
    const reached = list?.kind === "agent" && model.agents[list.id]?.link.state === "up";
    const reach = [listKey, reached].join("\n");
    const found = model.home.found;
    if (reach !== this.#reach && reached && files?.running === true && found?.read !== undefined && "problem" in found.read) this.#state.findInHome(found.query);
    this.#reach = reach;
    const tree = files?.running === true ? [listKey, reached, "", ...home.opened].join("\n") : undefined;
    if (tree !== this.#treeRead) {
      this.#treeRead = tree;
      if (tree !== undefined) {
        for (const path of ["", ...home.opened]) this.#state.readFolder(path);
        this.#state.readContext();
      }
    }
    const { index: read } = model.home;
    const index = (files?.running === true || docOn) && (read === undefined || "problem" in read) ? [listKey, reached].join("\n") : undefined;
    if (index !== this.#indexRead) {
      this.#indexRead = index;
      if (index !== undefined) this.#state.readIndex();
    }
    const path = docOn ? home.file?.path : undefined;
    const file = path === undefined ? undefined : [listKey, reached, path].join("\n");
    if (file !== this.#fileRead) {
      this.#fileRead = file;
      if (path?.startsWith(CONTEXT) === true) this.#state.readContext();
      if (path !== undefined && path !== CONTEXT && (path === "" || path.endsWith("/"))) this.#state.readFolder(path.replace(/\/$/, ""));
    }
    const reads = docOn && doc !== undefined ? JSON.stringify([listKey, reached, doc.reads]) : undefined;
    if (reads !== this.#readsRead) {
      this.#readsRead = reads;
      for (const each of docOn ? (doc?.reads ?? []) : []) {
        this.#state.readFile(each);
        this.#state.readLinksTo(each, linkName(each));
      }
    }
    // The page of `context/` is gone while the agent isn't reached. Once it is back, it goes to the file it was opened at.
    const contextAt = docOn && (doc?.context?.files.length ?? 0) > 0 ? path : undefined;
    if (contextAt !== this.#contextAt) {
      this.#contextAt = contextAt;
      if (contextAt !== undefined && home.file !== undefined && home.file.seek === undefined) home.file = { ...home.file, seek: opening(home.file) };
    }
    const needs = docOn && doc !== undefined ? JSON.stringify([reached, doc.needs]) : undefined;
    if (needs !== this.#needsRead) {
      this.#needsRead = needs;
      for (const each of docOn ? (doc?.needs.files ?? []) : []) this.#state.readFile(each);
      for (const each of docOn ? (doc?.needs.thumbnails ?? []) : []) this.#state.readThumbnail(each);
    }
  }

  seeking(): boolean {
    const { file } = this.#frame.home;
    return file?.seek !== undefined || file?.held !== undefined;
  }

  seek(): void {
    const { home } = this.#frame;
    const { file } = home;
    const seek = file?.seek ?? file?.held?.seek;
    if (file === undefined || seek === undefined || !this.#read(file)) return;
    if (file.seek === undefined && file.held !== undefined) {
      const { line, top } = file.held;
      if (this.#host.top() !== top) {
        home.file = { ...file, held: undefined };
        return;
      }
      if (this.#lineOf(file, seek, this.#host.laid()) === line) return;
    }
    const laid = this.#host.drawn();
    if (home.file !== file) return;
    home.file = { ...file, seek: undefined, held: undefined };
    const line = this.#lineOf(file, seek, laid);
    if (laid === undefined || line === undefined) return;
    this.#host.scroll(line, seek === "chosen" ? "shown" : seek === "found" && line !== this.#startOf(file, laid) ? "third" : "top");
    if (seek === "chosen" || this.#frame.levels.doc?.context === undefined) return;
    // The keys start in the file the page of `context/` was opened at, not in the page's first.
    const chosen = laid.lines.slice(line).find((each) => each.key !== undefined)?.key ?? file.chosen;
    home.file = { ...home.file, chosen, held: { seek, line, top: this.#host.top() } };
  }

  /** The line a file starts on, on the page of `context/`. */
  #startOf(file: OpenFile, laid: DocLines | undefined): number | undefined {
    return this.#frame.levels.doc?.context === undefined ? undefined : laid?.headings.get(placeIn(file.path));
  }

  /** The line that `seek` goes to in `file`, if it goes to one. */
  #lineOf(file: OpenFile, seek: Seek, laid: DocLines | undefined): number | undefined {
    if (laid === undefined) return undefined;
    if (seek === "chosen") {
      const line = laid.lines.findIndex((each) => each.key !== undefined && each.key === file.chosen);
      return line === -1 ? undefined : line;
    }
    const start = this.#startOf(file, laid);
    if (seek === "found") return (file.line === undefined ? undefined : laid.starts[file.line - 1]) ?? laid.found ?? start;
    const { heading } = seek;
    const onPage = this.#frame.levels.doc?.context !== undefined;
    return (heading === undefined ? undefined : laid.headings.get(onPage ? placeIn(file.path, heading) : heading)) ?? start;
  }

  #read(file: OpenFile): boolean {
    const { model, levels } = this.#frame;
    const { doc } = levels;
    const { home } = model;
    if (doc === undefined || doc.needs.files.some((path) => home.files[path] === undefined) || doc.needs.thumbnails.some((path) => home.thumbnails[path] === undefined)) return false;
    if (doc.context !== undefined) return home.context !== undefined && doc.context.files.every((each) => each.shown !== undefined);
    return doc.folder ? home.folders[file.path.replace(/\/$/, "")] !== undefined : doc.shown !== undefined;
  }
}
