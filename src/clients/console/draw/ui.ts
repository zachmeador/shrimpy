import {
  type Component,
  type EditorTheme,
  getTerminalColorMode,
  HStack,
  isKeyRelease,
  matchesKey,
  type OverlayHandle,
  ProcessTerminal,
  renderFakeCursor,
  ScrollView,
  setCapabilityOverrides,
  type Terminal,
  TuiAltScreen,
  VStack,
} from "@earendil-works/pi-tui";
import type { FileToSend } from "../../../contracts/chat/index.ts";
import {
  agentNameOf,
  type ClientState,
  commandNames,
  draftKey as keyOfDraft,
  type Item,
  notAttachable,
  type Open,
  openThreadOf,
  placeKey,
  placeOfThread,
  processOutputKey,
  writtenInOpen,
} from "../../state/index.ts";
import { type AgentTab, modelLines, type Row, SECTIONS, tabHolding, windowTitle } from "../../view/index.ts";
import { completions } from "./completions.ts";
import { fieldOf, keyInField, PASTE_END, PASTE_START } from "./field.ts";
import { homeAtStart, HomeKeys } from "./home.ts";
import { interrupt } from "./interrupt.ts";
import { KEYS_WIDTH, KeysLine, KeysList } from "./keys.ts";
import { drawList } from "./list.ts";
import { filesPasted, type Found, readClipboard, readFound } from "./machine.ts";
import { createPaint, isLight, role } from "./paint.ts";
import { fileDrawing, homePicture, imageDrawing, Pictures } from "./pictures.ts";
import { PieceEditor } from "./pieces.ts";
import { drawRail, recentRoomOf } from "./rail.ts";
import { Pane } from "./rows.ts";
import {
  draftKeyOf,
  foundRows,
  type Frame,
  groupWith,
  type Level,
  levelsAt,
  levelsOf,
  LIST,
  listRows,
  notesFor,
  onShow,
  openedKey,
  opensKey,
  pageRow,
  pageShown,
  type PageTarget,
  pageTargets,
  partsOfKey,
  RAIL,
  railRows,
  railWidth,
  rowKey,
  runningIn,
  type Screen,
  screenOf,
  sectionOf,
  writable,
} from "./screen.ts";
import { Prose } from "./steps.ts";
import { Conversation, Dock, Input, ThreadHeader } from "./thread.ts";
import { CLOSE_KEYS, keyHints, LATEST } from "./words.ts";

/** The terminal the console is drawn on. */
export type ConsoleTerminal = Terminal;

export interface DrawingOptions {
  state: ClientState;
  /** The person's terminal by default. */
  terminal?: ConsoleTerminal;
  /** The moment it is, for saying when things happened. */
  now?: () => number;
  /** How long after Ctrl+C another press still quits. 2 seconds by default. */
  quitWindowMs?: number;
  /** Told the level in front each time the screen is drawn again, for a test that waits until one is. */
  onDraw?: (screen: Screen) => void;
  /** The name of this machine, which the foot of the agents and rooms says beside the person's. */
  machine?: string;
  /**
   * Put the gateway's version on this machine, which `/update` does, and the
   * first screen offers while the gateway turns the console away for the
   * release it runs. Without it the console offers neither.
   */
  update?: (version: string) => void;
}

export interface Drawing {
  /** Resolves when the person has asked to leave. */
  readonly left: Promise<void>;
  /** Leave as if the person had asked to. */
  leave(): void;
  /** The screen as the terminal shows it now, a line to a row. */
  render(): string[];
  /** Give the terminal back, with the open thread printed back on it. */
  stop(): Promise<void>;
}

/** How often what moves moves: the shrimp walks, the lanterns pulse, the lighthouse's beam turns and the tide runs. */
const TICK_MS = 180;
/** How long the terminal is given to say what its background is. */
const COLORS_MS = 400;

/**
 * Draw the console on the terminal's whole screen and carry what the person
 * types to the state. The levels stand side by side as the width allows, the
 * keys are in one of them, and going back is the console's own: Right and
 * Enter open what is chosen, Left goes back, through what is typed first in a
 * thread, Esc goes back whatever is typed, and Tab is the other view of where
 * the keys are. Everything is drawn
 * again from the state's model after each change, and the screen scrolls,
 * selects and searches as pi-tui's whole screen does.
 */
export function startDrawing(options: DrawingOptions): Drawing {
  // A link in a message would show its text and hide where it goes. With this the address is printed with it.
  setCapabilityOverrides({ hyperlinks: false });

  const { state } = options;
  const now = options.now ?? Date.now;
  const updates = options.update !== undefined;
  const terminal = options.terminal ?? new ProcessTerminal();
  const trueColor = getTerminalColorMode() === "truecolor";
  const inFull = { toolCalls: false, thinking: false };
  const home = homeAtStart();
  const frame: Frame = {
    // Where the terminal has true color its ground is dusk until it says its background is light.
    paint: createPaint(trueColor ? "dusk" : "own"),
    tick: 0,
    height: () => Math.max(1, tui.terminal.rows - 1),
    width: () => Math.max(1, tui.terminal.columns),
    folded: false,
    front: "agents",
    model: state.model(),
    levels: levelsOf(state.model(), { now: now(), inFull, tab: "chat", home, updates }),
    archived: false,
    tab: "chat",
    home,
    inFull,
    chosen: { agents: undefined, list: undefined, page: undefined },
    running: new Set(),
    machine: options.machine,
    shut: new Set(),
    opened: new Set(),
    recentRoom: 0,
    searchAt: 0,
  };
  const tui = new TuiAltScreen(terminal, false, undefined, {
    scrollToEndIndicator: () => frame.paint.text(` ${LATEST} `, { tone: "ink", on: "raise" }),
  });

  let leave: () => void = () => undefined;
  const left = new Promise<void>((resolve) => {
    leave = resolve;
  });

  let waitingForSecondPress = false;
  const quitting = interrupt({
    windowMs: options.quitWindowMs ?? 2000,
    waiting(armed) {
      waitingForSecondPress = armed;
      update();
    },
  });

  const editorTheme: EditorTheme = {
    borderColor: (text) => frame.paint.text(text, "line2"),
    selectList: {
      selectedPrefix: (text) => frame.paint.text(text, role("fresh")),
      selectedText: (text) => frame.paint.text(text, role("fresh")),
      description: (text) => frame.paint.text(text, "ink3"),
      scrollInfo: (text) => frame.paint.text(text, "ink3"),
      noMatch: (text) => frame.paint.text(text, "ink3"),
    },
  };
  // The list of commands shows every command that can be written in a thread at once, as the terminal's mockup draws it.
  const editor = new PieceEditor(tui, editorTheme, { paddingX: 1, autocompleteMaxVisible: commandNames("dm").length });

  // What was typed in each thread, as it is typed, so that opening another thread doesn't lose or misplace it.
  const drafts = state.drafts<string>();
  let draftKey: string | undefined;
  editor.onChange = (typed) => {
    if (draftKey === undefined) return;
    if (typed === "") drafts.delete(draftKey);
    else drafts.set(draftKey, typed);
  };
  const syncDraft = (open: Open): void => {
    const key = draftKeyOf(open);
    if (key === draftKey) return;
    draftKey = key;
    const draft = key === undefined ? "" : (drafts.get(key) ?? "");
    if (draft !== editor.getText()) editor.setText(draft);
  };
  /** Put a message that was not sent back where it was typed, ahead of anything typed since. */
  const restore = (key: string | undefined, text: string): void => {
    if (key === undefined) return;
    if (key === draftKey) {
      const typed = editor.getText();
      editor.setText(typed === "" ? text : `${text}\n${typed}`);
      tui.requestRender();
    } else {
      const later = drafts.get(key);
      drafts.set(key, later === undefined ? text : `${text}\n${later}`);
    }
  };

  // What is written is the state's to act on, and a text it does not take goes back where it was typed.
  editor.onSubmit = (text) => {
    const words = editor.wordsOf(text);
    const files = editor.filesIn(text);
    if (words === "" && files.length === 0) return;
    const { item } = state.model().open;
    const written = files.length === 0 ? writtenInOpen(state.model(), words, updates) : undefined;
    void state.write(words, files).then((taken) => {
      if (taken) editor.sent(text);
      else restore(item === undefined || item.place.kind === "read-only" ? undefined : state.draftKeyOf(item), text);
      if (taken && written?.do === "search") openSearch(written.query);
    });
  };

  const attach = (file: FileToSend): void => {
    const refused = notAttachable(editor.waiting(), { name: file.name, size: file.bytes.byteLength });
    if (refused === undefined) editor.attach(file);
    else state.note(refused);
  };
  const attachFound = (found: readonly Found[]): void => {
    for (const each of found) {
      const refused = notAttachable(editor.waiting(), each);
      const file = refused === undefined ? readFound(each) : undefined;
      if (refused !== undefined) state.note(refused);
      else if (file !== undefined) editor.attach(file);
    }
  };
  const paste = (text: string): void => {
    const found = filesPasted(text);
    if (found === undefined) editor.handleInput(`${PASTE_START}${text}${PASTE_END}`);
    else attachFound(found);
  };
  async function fromClipboard(): Promise<void> {
    const key = draftKey;
    const held = await readClipboard();
    if (key !== draftKey || focused !== editor) return;
    if (held === "unreadable") state.note({ kind: "no-clipboard" });
    else if (held === "empty") return;
    else if ("files" in held) attachFound(held.files);
    else if ("picture" in held) attach(held.picture);
    else paste(held.text);
    update();
  }

  // The screen as it was last drawn, which says what the keys do in front.
  let current: Screen = screenOf(frame);
  // While what is typed in a thread starts with a slash, the editor lists the commands that can be written there, and the models of the agent after `/model `; after an `@`, the agents of the room.
  editor.setAutocompleteProvider(
    completions({
      commands: () => frame.levels.thread?.commands ?? [],
      mentionable: () => frame.levels.thread?.mentionable ?? [],
      async models() {
        const model = state.model();
        const { item } = model.open;
        if (item?.place.kind !== "agent") return undefined;
        const models = await state.models();
        const defaultModel = state.model().agents[item.place.id]?.defaultModel;
        return models === undefined || defaultModel === undefined ? undefined : modelLines(models, defaultModel, agentNameOf(model, item.place.id));
      },
    }),
  );

  /** Put `level` in front, and draw it. */
  function go(level: Level): void {
    frame.front = level;
    update();
  }
  const focusItem = (): void => {
    if (frame.model.open.item !== undefined) go("item");
  };

  /** Open what a row is: an agent's list or a room's, a thread of recent in its own, a section of the first screen or a group of agents in it, the search or what it found, an agent's page, or a thread in the open list. */
  function open(row: Row): void {
    if (row.kind === "section") {
      toggleSection(row.id);
      return;
    }
    if (row.kind === "group") {
      toggleGroup(row.id);
      return;
    }
    if (row.kind === "search") {
      frame.chosen.agents = rowKey(row);
      openSearch();
      return;
    }
    if (row.kind === "hit") {
      const hit = frame.levels.search?.hits.find((each) => each.id === row.id);
      if (hit === undefined) return;
      resultChosen = rowKey(hit);
      state.openHit(hit.hit);
      go("item");
      return;
    }
    if (frame.model.search !== undefined) state.closeSearch();
    if (row.kind === "recent") {
      frame.chosen.agents = rowKey(row);
      const place = placeOfThread(state.model(), row.id);
      if (place?.kind === "agent") state.openFrom(place.id, row.id);
      else if (place?.kind === "room") {
        state.selectRoom(place.id);
        state.openThread(row.id);
      }
      go("item");
      return;
    }
    if (row.kind === "agent" || row.kind === "in-group" || row.kind === "room" || row.kind === "read-only") {
      frame.chosen.agents = rowKey(row);
      if (row.kind === "agent" || row.kind === "in-group") state.selectAgent(row.id);
      else if (row.kind === "room") state.selectRoom(row.id);
      else state.selectReadOnly(row.id);
      go("list");
      return;
    }
    frame.chosen.list = rowKey(row);
    landing = false;
    if (row.kind === "page") {
      openPage();
      return;
    }
    // The row of the archived threads opens them in place, and shuts them again.
    if (row.kind === "archived") {
      frame.archived = !frame.archived;
      go("list");
      return;
    }
    state.openThread(row.id);
    go("item");
  }

  /** Put a new search for `query` in front, or without it the one that is still open, on the result the person chose in it. */
  function openSearch(query?: string): void {
    const { search } = state.model();
    if (query !== undefined || search === undefined) resultChosen = undefined;
    const typed = query ?? search?.query ?? "";
    state.search(typed);
    go("list");
    frame.searchAt = fieldOf(frame.levels.search?.query ?? typed).at;
  }

  /** Shut the section of the first screen called `name`, with the keys on its label, or open it, with the keys on its first row. */
  function toggleSection(name: string): void {
    const section = SECTIONS.find((each) => each === name);
    if (section === undefined) return;
    if (!frame.shut.delete(section)) frame.shut.add(section);
    const row = railRows(frame).find((each) => (each.kind === "section" ? each.id === section : sectionOf(each.kind) === section));
    if (row !== undefined) frame.chosen.agents = rowKey(row);
    go("agents");
  }

  /** Open the group called `name` in place under the listed agents, or shut it, with the keys on its row. */
  function toggleGroup(name: string): void {
    if (!frame.opened.delete(name)) frame.opened.add(name);
    frame.chosen.agents = rowKey({ kind: "group", id: name });
    go("agents");
  }

  /** Put the agent's page where the thread was, and the keys on it, closing what was open in the list. */
  function openPage(): void {
    pageChosen = true;
    state.closeItem();
    homeKeys.close();
    go("item");
  }

  /** Show the tab `tab` of the agent's list, on its first thread. */
  const setTab = (tab: AgentTab): void => {
    frame.tab = tab;
    frame.chosen.list = undefined;
    go("list");
  };

  /** Jump to `threadId` from the list of the agent with member ID `agent`. */
  function jumpTo(agent: string, threadId: string): void {
    state.openFrom(agent, threadId);
    go("item");
  }

  /** What → or a click does on a selectable row of the agent's page. */
  function openTarget(target: PageTarget): void {
    frame.chosen.page = target.key;
    switch (target.kind) {
      case "process":
      case "once":
        jumpTo(target.agent, target.threadId);
        return;
      case "trigger":
        if (target.target.kind === "thread") jumpTo(target.agent, target.target.threadId);
        else if (homeKeys.open(target.target.path)) go("item");
        return;
    }
  }

  const prose = new Prose();
  const rail = new Pane(frame, "ground", (width, height) => drawRail(frame, width, height, notesFor(frame, "agents"), open), () => go("agents"));
  const list = new Pane(
    frame,
    "list",
    (width, height) =>
      drawList(frame, width, height, notesFor(frame, "list"), { open, tab: setTab, files: (row) => homeKeys.openRow(row), toggle: (path) => homeKeys.toggleFolder(path) }),
    () => {
      if (frame.model.open.list !== undefined || frame.levels.search !== undefined) go("list");
    },
  );
  const header = new ThreadHeader(frame, () => turnOver(), focusItem);
  const dock = new Dock(frame, jumpTo);
  const cursor = renderFakeCursor("\u0000");
  const [cursorStart = "", cursorEnd = ""] = cursor.split("\u0000");
  const input = new Input(frame, editor, focusItem, { start: cursorStart, end: cursorEnd });
  const pictures = new Pictures(() => {
    if (!stopped) update();
  });
  const conversation = new Conversation(
    frame,
    prose,
    (width) => header.render(width).length + dock.render(width).length + input.render(width).length,
    {
      openTarget,
      doc: { open: (target) => homeKeys.openTarget(target), picture: homePicture(state, pictures) },
      jump: jumpTo,
      latest: () => showLatest(),
      files: fileDrawing(state, pictures),
      sessionFiles: fileDrawing(state, pictures, "view"),
      images: (session) => imageDrawing(state, pictures, session, frame.model.open.item?.thread),
    },
  );
  const scroll = new ScrollView(conversation, { follow: "end", primary: true });
  const pageScroll = new ScrollView(conversation, { follow: "none", primary: true });
  function scrollPage(line: number, where: "shown" | "third" | "top"): void {
    const top = pageScroll.scrollTop;
    const height = pageScroll.viewportHeight;
    if (where !== "shown") pageScroll.scrollTo(Math.max(0, line - (where === "third" ? Math.floor(height / 3) : 1)));
    else if (line < top) pageScroll.scrollTo(line);
    else if (line >= top + height) pageScroll.scrollTo(line - height + 1);
    tui.requestRender();
  }
  const homeKeys = new HomeKeys(frame, state, {
    go,
    update,
    openPage,
    setTab,
    back,
    laid: () => conversation.layDoc(),
    drawn() {
      tui.renderNow();
      return conversation.layDoc();
    },
    top: () => pageScroll.scrollTop,
    scroll: scrollPage,
  });
  const threadShown = (): boolean => !pageShown(frame.model);
  const thread = new VStack([
    { component: header },
    { component: scroll, basis: 0, grow: 1, minSize: 1, visible: threadShown },
    { component: pageScroll, basis: 0, grow: 1, minSize: 1, visible: () => !threadShown() },
    { component: dock },
    { component: input },
  ]);
  const divider = (): Component => ({
    render: () => Array.from({ length: frame.height() }, () => frame.paint.lay(frame.paint.text("│", "line"), 1, "ground")),
    invalidate() {},
  });
  // A size that changes can put another level on show, which changes whether the person is looking at the thread, and gives recent another number of rows.
  let drawnSize = "";
  const watchSize: Component = {
    render(width) {
      const size = `${String(width)}x${String(frame.height())}`;
      if (size !== drawnSize) {
        drawnSize = size;
        queueMicrotask(update);
      }
      return [];
    },
    invalidate() {},
  };
  const keysLine = new KeysLine(frame, () => {
    if (waitingForSecondPress) return "quit-again";
    if (keys !== undefined) return [CLOSE_KEYS];
    const typed = current.can.send && editor.getText() !== "";
    const first = frame.front === "agents";
    const { kind, id } = partsOfKey(first ? frame.chosen.agents : undefined);
    const section = kind !== "group" && sectionOf(kind) !== undefined;
    const clear = frame.front === "list" && ((frame.levels.search?.query ?? "") !== "" || (frame.levels.files !== undefined && home.field.text !== ""));
    const latest = frame.front === "item" && frame.levels.thread?.around === true;
    return keyHints({ send: current.can.send, choose: current.can.choose, opened: kind === "group" && frame.opened.has(id), back: current.can.back, typed, first, update: first && frame.levels.agents.update !== undefined, section, clear, latest });
  });
  const levelsShown = (count: 1 | 2 | 3) => (viewport: { width: number }) => levelsAt(viewport.width, frame.folded, frame.front) === count;
  tui.setLayoutRoot(
    new VStack([
      { component: watchSize, basis: 0, shrink: 0 },
      {
        component: new HStack([
          { component: rail, basis: 0, grow: 1, visible: () => frame.front === "agents" },
          { component: list, basis: 0, grow: 1, visible: () => frame.front === "list" },
          { component: thread, basis: 0, grow: 1, visible: () => frame.front === "item" },
        ]),
        basis: 0,
        grow: 1,
        visible: levelsShown(1),
      },
      {
        component: new HStack([
          { component: list, basis: LIST, shrink: 0 },
          { component: divider(), basis: 1, shrink: 0 },
          { component: thread, basis: 0, grow: 1 },
        ]),
        basis: 0,
        grow: 1,
        visible: levelsShown(2),
      },
      {
        component: new HStack([
          { component: rail, basis: RAIL, shrink: 0 },
          { component: divider(), basis: 1, shrink: 0 },
          { component: list, basis: LIST, shrink: 0 },
          { component: divider(), basis: 1, shrink: 0 },
          { component: thread, basis: 0, grow: 1 },
        ]),
        basis: 0,
        grow: 1,
        visible: levelsShown(3),
      },
      { component: keysLine, basis: 1, shrink: 0 },
    ]),
  );

  // The list of every key, while it is open.
  let keys: OverlayHandle | undefined;
  const keysList = new KeysList(frame, () => closeKeys());
  const openKeys = (): void => {
    keys = tui.showOverlay(keysList, { width: Math.min(KEYS_WIDTH, Math.max(1, frame.width() - 4)), anchor: "center", nonCapturing: true });
    update();
  };
  const closeKeys = (): void => {
    keys?.hide();
    keys = undefined;
    update();
  };

  // What moves, moves only while something works or the lighthouse's beam turns, so that a screen at rest is not drawn again for nothing.
  let ticker: ReturnType<typeof setInterval> | undefined;
  const animate = (moving: boolean): void => {
    if (moving && ticker === undefined) {
      ticker = setInterval(() => {
        frame.tick += 1;
        tui.requestRender();
      }, TICK_MS);
    } else if (!moving && ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  };

  // What was open when the screen was last drawn, so that what the state opens, as it opens the only agent's list, is put in front.
  let listOpen: string | undefined;
  let itemOpen: Item | undefined;
  // An agent's list that is opened starts on the row where the agent is working, once it has said which sessions it has.
  let landing = false;
  // The person chose the agent's name on its list, which is otherwise chosen only while the list has no thread.
  let pageChosen = false;
  // The result of a search the person chose since they last typed in it. Until then the keys are on the first one.
  let resultChosen: string | undefined;
  let focused: Component | null | undefined;
  let title: string | undefined;
  let shown: string | undefined;
  // The agent, whether it was reached and the triggers the page on show was read for, so that it is read again when it next comes on show, the agent is reached, or a trigger comes or goes.
  let pageRead: string | undefined;
  function turnOver(): void {
    if (!homeKeys.turnOver()) state.turnOver();
  }
  function seekFile(): void {
    if (!stopped) homeKeys.seek();
  }
  let hitShown: string | undefined;
  function scrollToHit(): void {
    const hit = hitShown;
    if (hit === undefined || stopped || frame.levels.thread?.messages.some((each) => each.id === hit) !== true) return;
    hitShown = undefined;
    tui.renderNow();
    const line = conversation.lineOf(hit);
    if (line === undefined) return;
    scroll.scrollTo(Math.max(0, line - Math.floor(scroll.viewportHeight / 3)));
    tui.requestRender();
  }
  function showLatest(): void {
    const { item } = frame.model.open;
    if (item?.thread !== undefined) state.openThread(item.thread);
  }
  // Background processes whose output tail has already been requested while currently visible with tool calls in full.
  const followedOutputs = new Map<string, () => void>();

  function update(): void {
    const model = state.model();
    frame.model = model;
    const { list: openList, item } = model.open;
    const listKey = openList === undefined ? undefined : placeKey(openList);
    if (listKey !== listOpen) {
      if (listOpen === undefined && listKey !== undefined) frame.front = item === undefined ? "list" : "item";
      // An agent can have two rows, and the keys stay on the one that opened its list.
      const on = railRows(frame).find((each) => rowKey(each) === frame.chosen.agents);
      if (listKey !== undefined && (on === undefined || opensKey(on) !== listKey)) frame.chosen.agents = listKey;
      frame.chosen.list = undefined;
      frame.archived = false;
      frame.tab = "chat";
      pageChosen = false;
      homeKeys.reset();
      landing = openList?.kind === "agent";
    }
    if (opened(itemOpen, item)) {
      frame.front = "item";
      // A thread opens its agent's list on the tab that holds it, and opens archived threads if it is one.
      frame.tab = tabHolding(model) ?? frame.tab;
      if (openThreadOf(model)?.archived === true) frame.archived = true;
      frame.chosen.list = openedKey(item) ?? frame.chosen.list;
      pageChosen = false;
      landing = false;
      homeKeys.close();
    }
    listOpen = listKey;
    itemOpen = item;
    const searching = model.search !== undefined;
    if (openList === undefined) {
      if (!(searching && frame.front === "list")) frame.front = "agents";
    }
    // With nothing open in it, an agent's list has its page where the thread was, and the keys can be there.
    else if (item === undefined && frame.front === "item" && openList.kind !== "agent") frame.front = "list";

    frame.running = runningIn(model);
    frame.levels = levelsOf(model, { now: now(), inFull, tab: frame.tab, home, updates });
    const { agents, list: listLevel, thread: threadLevel, page, doc, files } = frame.levels;
    frame.recentRoom = recentRoomOf(frame, railWidth(frame.width(), frame.folded), frame.height(), notesFor(frame, "agents"));
    // A group's row has the keys for an open agent in it that isn't listed, until a message to that one lists it.
    if (frame.front !== "agents" && partsOfKey(frame.chosen.agents).kind === "group" && listKey !== undefined) frame.chosen.agents = listKey;
    frame.chosen.agents = keptOnRail(frame);
    if (files !== undefined && frame.levels.search === undefined) homeKeys.chooseRow();
    else if (frame.levels.search !== undefined) frame.chosen.list = kept(foundRows(frame.levels.search), resultChosen);
    else {
      const rows = listLevel === undefined ? [] : listRows(listLevel, frame.archived);
      const nameRow = listLevel?.ofAgent === true ? rowKey(pageRow(listLevel)) : undefined;
      frame.chosen.list ??= openedKey(item) ?? (pageShown(model) && frame.front === "item" ? nameRow : undefined);
      // A list starts on its first thread, below the agent's name, and the name is chosen only while there is none, unless the person chose it.
      const first = rows.find((each) => each.kind !== "page");
      if (first !== undefined && (frame.chosen.list === undefined || (frame.chosen.list === nameRow && !pageChosen))) frame.chosen.list = rowKey(first);
      if (landing && listLevel?.settled === true && rows.length > 0) {
        landing = false;
        const busy = rows.find((each) => each.kind !== "page" && each.working);
        if (busy !== undefined) frame.chosen.list = rowKey(busy);
      }
      frame.chosen.list = kept(rows, frame.chosen.list);
    }
    const docOn = pageShown(model) && doc !== undefined;
    if (docOn) homeKeys.chooseTarget(conversation.layDoc()?.targets ?? []);
    else {
      const targets = pageTargets(page);
      if (!targets.some((each) => each.key === frame.chosen.page)) frame.chosen.page = targets[0]?.key;
    }

    const itemOnShow = onShow(frame.width(), frame.folded, frame.front).includes("item");
    const pageOn = pageShown(model) && home.file === undefined && page !== undefined && !page.off && itemOnShow;
    const said = pageOn ? model.agents[page.agent] : undefined;
    const reading = pageOn ? [listKey, said?.link.state, ...(said?.triggers ?? []).map((each) => each.name)].join("\n") : undefined;
    if (reading !== pageRead) {
      pageRead = reading;
      if (reading !== undefined) state.readPage();
    }
    homeKeys.read(listKey, docOn);

    const visibleProcs =
      inFull.toolCalls && itemOnShow
        ? pageOn && home.file === undefined
          ? page.processes
          : threadLevel !== undefined
            ? threadLevel.still.processes.slice(0, 1)
            : []
        : [];
    const wantedOutputs = new Set(visibleProcs.map((proc) => processOutputKey(proc.agent, proc.id)));
    for (const [key, stop] of followedOutputs) {
      if (wantedOutputs.has(key)) continue;
      stop();
      followedOutputs.delete(key);
    }
    for (const proc of visibleProcs) {
      const key = processOutputKey(proc.agent, proc.id);
      if (!followedOutputs.has(key)) followedOutputs.set(key, state.followProcessOutput(proc.agent, proc.id));
    }

    // The person is looking at a thread while it is on show, whichever view of it is.
    state.look(item !== undefined && itemOnShow);
    // Another thread, or another view of one, opens at its end, where what is new is, and the page and a file of the home at their top.
    const showing = item === undefined ? (pageShown(model) ? `page ${home.file?.path ?? ""} ${String(home.file?.source)}` : undefined) : JSON.stringify(item);
    if (showing !== shown) {
      shown = showing;
      hitShown = item?.at?.message;
      if (item === undefined) pageScroll.scrollToStart();
      else scroll.scrollToEnd();
    }
    if (hitShown !== undefined) queueMicrotask(scrollToHit);
    if (homeKeys.seeking()) queueMicrotask(seekFile);
    syncDraft(model.open);
    const next = frame.front === "item" && writable(frame) && keys === undefined ? editor : null;
    if (focused !== next) {
      focused = next;
      tui.setFocus(next);
    }
    const working = agents.rows.filter((each) => each.kind === "agent" && each.working).length;
    const beaming = !agents.stale && agents.unread > 0 && onShow(frame.width(), frame.folded, frame.front).includes("agents");
    animate(working > 0 || beaming || threadLevel?.working !== undefined || (threadLevel?.still.processes.length ?? 0) > 0);
    const named = windowTitle(working, agents.unread);
    if (named !== title) {
      title = named;
      terminal.setTitle(named);
    }
    current = screenOf(frame);
    tui.requestRender();
    options.onDraw?.(current);
  }

  /** The rows of the list the keys are in, as they are drawn, and which of them is chosen. */
  function inFront(): { rows: Row[]; chosen: string | undefined } {
    if (frame.front === "agents") return { rows: railRows(frame), chosen: frame.chosen.agents };
    if (frame.levels.search !== undefined) return { rows: foundRows(frame.levels.search), chosen: frame.chosen.list };
    return { rows: frame.levels.list === undefined ? [] : listRows(frame.levels.list, frame.archived), chosen: frame.chosen.list };
  }

  /** Move the chosen row of the list the keys are in by `by`. */
  function choose(by: number): void {
    const { rows, chosen } = inFront();
    const at = Math.max(0, rows.findIndex((each) => rowKey(each) === chosen));
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + by))];
    if (next === undefined) return;
    if (frame.front === "agents") frame.chosen.agents = rowKey(next);
    else if (frame.levels.search !== undefined) resultChosen = rowKey(next);
    else {
      frame.chosen.list = rowKey(next);
      pageChosen = next.kind === "page";
    }
    landing = false;
    update();
  }

  /**
   * Go back a level: from a file or folder of an agent's home to what was open
   * before it, or else to the files tab; from what is open to its list and from
   * a list to the agents and rooms.
   */
  function back(): void {
    if (homeKeys.back()) return;
    if (frame.front === "item") go("list");
    else if (frame.front === "list") {
      if (frame.model.search !== undefined) state.closeSearch();
      go("agents");
    }
  }

  /**
   * What a key does where the keys are on an agent's page: ← goes back, ↑ ↓
   * choose a process, trigger, one-shot trigger or home entry, and → opens it.
   * Whether the key was one of these: the others, as PgUp and PgDn are, scroll
   * the page as a thread's.
   */
  function onPage(data: string): boolean {
    if (frame.levels.doc !== undefined) return homeKeys.onFile(data);
    if (matchesKey(data, "left")) {
      back();
      return true;
    }
    const targets = pageTargets(frame.levels.page);
    const at = Math.max(0, targets.findIndex((each) => each.key === frame.chosen.page));
    if (targets.length === 0) return false;
    if (matchesKey(data, "up") || matchesKey(data, "down")) {
      const chosen = targets[Math.max(0, Math.min(targets.length - 1, at + (matchesKey(data, "up") ? -1 : 1)))]?.key;
      frame.chosen.page = chosen;
      update();
      // The chosen row stays on show, as the page scrolls.
      tui.renderNow();
      const line = chosen === undefined ? undefined : conversation.lineOf(chosen);
      if (line !== undefined) scrollPage(line, "shown");
      return true;
    }
    if (!matchesKey(data, "right") && !matchesKey(data, "enter")) return false;
    const target = targets[at];
    if (target !== undefined) openTarget(target);
    return true;
  }

  function onSearch(data: string): void {
    const query = frame.levels.search?.query ?? "";
    if (matchesKey(data, "up") || matchesKey(data, "down")) {
      choose(matchesKey(data, "up") ? -1 : 1);
      return;
    }
    const keyed = matchesKey(data, "enter") ? "end" : keyInField({ text: query, at: frame.searchAt }, data);
    if (keyed === "end") {
      const { rows, chosen } = inFront();
      const row = rows.find((each) => rowKey(each) === chosen);
      if (row !== undefined) open(row);
    } else if (keyed === "start") back();
    else if (keyed !== undefined) {
      frame.searchAt = keyed.at;
      if (keyed.text === query) update();
      else {
        resultChosen = undefined;
        state.search(keyed.text);
      }
    }
  }

  /** What a key does where the keys are in a list. */
  function onList(data: string): void {
    const offered = frame.front === "agents" ? frame.levels.agents.update : undefined;
    if (offered !== undefined && matchesKey(data, "enter")) options.update?.(offered);
    else if (matchesKey(data, "up") || matchesKey(data, "down")) choose(matchesKey(data, "up") ? -1 : 1);
    else if (matchesKey(data, "right") || matchesKey(data, "enter")) {
      const { rows, chosen } = inFront();
      const row = rows.find((each) => rowKey(each) === chosen);
      if (row !== undefined) open(row);
    } else if (matchesKey(data, "left")) back();
    else if (matchesKey(data, "tab") && frame.front === "list" && frame.levels.list?.ofAgent === true) {
      const { tabs } = frame.levels.list;
      setTab(tabs[(tabs.indexOf(frame.tab) + 1) % tabs.length] ?? "chat");
    } else if (matchesKey(data, "tab") && frame.front === "agents") {
      const { rows, chosen } = inFront();
      const row = rows.find((each) => rowKey(each) === chosen);
      const section = row === undefined ? undefined : row.kind === "section" ? row.id : sectionOf(row.kind);
      const group = row?.kind === "group" ? row.id : row?.kind === "in-group" ? groupWith(frame, row.id)?.name : undefined;
      if (group !== undefined) toggleGroup(group);
      else if (section !== undefined) toggleSection(section);
    }
  }

  tui.addInputListener((data) => {
    // A terminal that reports keys being let go sends one more event for each press, and a key is pressed once.
    if (isKeyRelease(data)) return undefined;
    // The other overlay is pi-tui's search of the thread, whose keys are its own until Esc closes it.
    if (keys === undefined && tui.hasOverlay()) return undefined;
    if (keys !== undefined) {
      if (matchesKey(data, "escape") || matchesKey(data, "ctrl+g") || matchesKey(data, "left")) closeKeys();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+c")) {
      // What is typed is only there to clear where there is an input to see it in.
      const pressed = quitting.press(writable(frame) && editor.getText() !== "");
      if (pressed === "cleared") editor.setText("");
      if (pressed === "quit") leave();
      update();
      return { consume: true };
    }
    quitting.other();
    if (matchesKey(data, "ctrl+g")) {
      openKeys();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+v")) {
      if (focused === editor) void fromClipboard();
      return { consume: true };
    }
    if (focused === editor && data.startsWith(PASTE_START) && data.endsWith(PASTE_END)) {
      paste(data.slice(PASTE_START.length, -PASTE_END.length));
      update();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+d")) {
      if (editor.getText() === "") leave();
      // With something typed, Ctrl+D is the editor's, where the keys are in it.
      return editor.getText() !== "" && frame.front === "item" ? undefined : { consume: true };
    }
    if (matchesKey(data, "ctrl+\\")) {
      frame.folded = !frame.folded;
      update();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+n")) {
      const { list: openList } = frame.model.open;
      if (frame.levels.list?.startable === true && !(frame.front === "list" && frame.levels.search !== undefined)) {
        const about = homeKeys.about();
        if (frame.model.search !== undefined) state.closeSearch();
        if (openList?.kind === "agent" && about !== undefined) drafts.set(keyOfDraft({ place: { kind: "agent", id: openList.id }, thread: undefined }), about);
        if (openList?.kind === "agent") frame.tab = "chat";
        state.startThread();
        go("item");
      }
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+l") && frame.front === "item" && frame.levels.thread?.around === true) {
      showLatest();
      return { consume: true };
    }
    if (matchesKey(data, "ctrl+o") || matchesKey(data, "ctrl+t")) {
      if (matchesKey(data, "ctrl+o")) inFull.toolCalls = !inFull.toolCalls;
      else inFull.thinking = !inFull.thinking;
      update();
      return { consume: true };
    }
    // Esc closes the list of commands, which the editor does, empties the search's field, and otherwise goes back a level, whatever is typed.
    if (matchesKey(data, "escape")) {
      if (frame.front === "item" && editor.isShowingAutocomplete()) return undefined;
      if (frame.front === "list" && (frame.levels.search?.query ?? "") !== "") {
        frame.searchAt = 0;
        state.search("");
      } else if (!(frame.front === "list" && frame.levels.files !== undefined && homeKeys.clear())) back();
      return { consume: true };
    }
    if (frame.front === "list" && frame.levels.search !== undefined) {
      onSearch(data);
      return { consume: true };
    }
    if (frame.front === "list" && frame.levels.files !== undefined) {
      homeKeys.onTab(data);
      return { consume: true };
    }
    if (frame.front !== "item") {
      onList(data);
      return { consume: true };
    }
    if (pageShown(frame.model)) return onPage(data) ? { consume: true } : undefined;
    if (matchesKey(data, "tab")) {
      // While the editor lists commands, Tab is the editor's: it puts the chosen command in the input.
      if (editor.isShowingAutocomplete()) return undefined;
      state.turnOver();
      return { consume: true };
    }
    if (matchesKey(data, "left")) {
      // Left crosses what is typed first, and goes back from its start.
      const { line, col } = editor.getCursor();
      if (writable(frame) && (line > 0 || col > 0)) return undefined;
      back();
      return { consume: true };
    }
    return undefined;
  });

  const unsubscribe = state.subscribe(update);
  update();
  tui.start();
  if (trueColor) {
    void tui.queryTerminalColors({ timeoutMs: COLORS_MS }).then((colors) => {
      const wool = colors.background !== undefined && isLight(colors.background) ? "day" : "dusk";
      if (wool === frame.paint.wool) return;
      frame.paint = createPaint(wool);
      tui.invalidate();
      tui.requestRender(true);
    });
  }

  let stopped = false;
  return {
    left,
    leave: () => leave(),
    render() {
      tui.renderNow();
      return tui.getScreenLines();
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      unsubscribe();
      animate(false);
      quitting.close();
      keys?.hide();
      // Leaving prints the open thread back where the console was, as what was said, with no ground under it.
      tui.setLayoutRoot({
        render: (width) => {
          const shown = frame.model.open.item === undefined ? [] : conversation.said(width);
          const named = frame.levels.session?.title ?? frame.levels.thread?.title;
          return named === undefined ? shown : [frame.paint.runs([[` ${named}`, { tone: "ink", bold: true }]]), ...shown];
        },
        invalidate() {},
      });
      tui.stop();
      await terminal.drainInput(250, 25);
    },
  };
}

/** `chosen` if it is still one of `rows`, and else the first of them. */
const kept = (rows: readonly Row[], chosen: string | undefined): string | undefined =>
  rows.some((each) => rowKey(each) === chosen) ? chosen : rows[0] === undefined ? undefined : rowKey(rows[0]);

/**
 * The row chosen on the agents and rooms as `kept` has it, or for one that
 * isn't there the nearest that is: an agent's other row, the row of its group,
 * or the label of its section while that is shut.
 */
function keptOnRail(frame: Frame): string | undefined {
  const rows = railRows(frame);
  const { agents: chosen } = frame.chosen;
  const { kind, id } = partsOfKey(chosen);
  const section = sectionOf(kind);
  const group = groupWith(frame, id);
  const near = [
    chosen,
    ...(section === "agents" ? [rowKey({ kind: "agent", id }), rowKey({ kind: "in-group", id })] : []),
    ...(group === undefined ? [] : [rowKey({ kind: "group", id: group.name })]),
    ...(section === undefined ? [] : [rowKey({ kind: "section", id: section })]),
  ];
  return near.find((key) => rows.some((each) => rowKey(each) === key)) ?? kept(rows, chosen);
}

/**
 * Whether `now` is another thread than `before` that was opened in the list.
 * A new thread that comes to be with its first message is the one that was open.
 */
function opened(before: Item | undefined, now: Item | undefined): boolean {
  if (now === undefined) return false;
  if (before !== undefined) return before.thread !== undefined && before.thread !== now.thread;
  return true;
}

