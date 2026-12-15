import { matchesKey } from "@earendil-works/pi-tui";
import type { ClientState } from "../../state/index.ts";
import { type AgentTab, linkName } from "../../view/index.ts";
import type { DocLines, DocTarget } from "./doc.ts";
import { type Field, keyInField } from "./field.ts";
import { turnsOver } from "./page.ts";
import { type FilesRow, filesRows, type Frame, type Home, type Level, type OpenFile, pageShown } from "./screen.ts";

export interface HomeHost {
  go(level: Level): void;
  update(): void;
  openPage(): void;
  setTab(tab: AgentTab): void;
  back(): void;
  laid(): DocLines | undefined;
  drawn(): DocLines | undefined;
  scroll(line: number, where: "shown" | "third" | "top"): void;
}

const earlier = ({ trail: _trail, ...file }: OpenFile): Omit<OpenFile, "trail"> => ({ ...file, seek: undefined });

export const homeAtStart = (): Home => ({ opened: new Set(), field: { text: "", at: 0 }, recent: false, sort: "name", file: undefined });

export class HomeKeys {
  readonly #frame: Frame;
  readonly #state: ClientState;
  readonly #host: HomeHost;
  #foundFirst = false;
  #treeRead: string | undefined;
  #indexRead: string | undefined;
  #fileRead: string | undefined;
  #needsRead: string | undefined;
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
      seek: how.heading !== undefined ? { heading: how.heading } : found.length > 0 ? "found" : undefined,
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
    const path = frame.home.file?.path;
    const seat = rows.find((each) => "path" in each && !each.key.startsWith("recent") && (path === each.path || path === `${each.path}/`));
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
          home.file = { ...home.file, seek: target.heading === undefined ? undefined : { heading: target.heading } };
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
      frame.home.file = { ...file, source: !file.source, seek: file.found.length > 0 ? "found" : undefined };
      this.#host.update();
    }
    return true;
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
      if (tree !== undefined) for (const path of ["", ...home.opened]) this.#state.readFolder(path);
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
      if (path !== undefined && (path === "" || path.endsWith("/"))) this.#state.readFolder(path.replace(/\/$/, ""));
      else if (path !== undefined) {
        this.#state.readFile(path);
        this.#state.readLinksTo(path, linkName(path));
      }
    }
    const needs = docOn && doc !== undefined ? JSON.stringify([reached, doc.needs]) : undefined;
    if (needs !== this.#needsRead) {
      this.#needsRead = needs;
      for (const each of docOn ? (doc?.needs.files ?? []) : []) this.#state.readFile(each);
      for (const each of docOn ? (doc?.needs.thumbnails ?? []) : []) this.#state.readThumbnail(each);
    }
  }

  seeking(): boolean {
    return this.#frame.home.file?.seek !== undefined;
  }

  seek(): void {
    const { home } = this.#frame;
    const file = home.file;
    if (file?.seek === undefined || !this.#read(file)) return;
    const laid = this.#host.drawn();
    if (home.file !== file) return;
    home.file = { ...file, seek: undefined };
    const { seek } = file;
    const line =
      laid === undefined
        ? undefined
        : seek === "chosen"
          ? laid.lines.findIndex((each) => each.key !== undefined && each.key === file.chosen)
          : seek === "found"
            ? ((file.line === undefined ? undefined : laid.starts[file.line - 1]) ?? laid.found)
            : laid.headings.get(seek.heading);
    if (line !== undefined && line !== -1) this.#host.scroll(line, seek === "chosen" ? "shown" : seek === "found" ? "third" : "top");
  }

  #read(file: OpenFile): boolean {
    const { model, levels } = this.#frame;
    const { doc } = levels;
    const { home } = model;
    if (doc === undefined || doc.needs.files.some((path) => home.files[path] === undefined) || doc.needs.thumbnails.some((path) => home.thumbnails[path] === undefined)) return false;
    return doc.folder ? home.folders[file.path.replace(/\/$/, "")] !== undefined : doc.shown !== undefined;
  }
}
