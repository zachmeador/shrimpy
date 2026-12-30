import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { setCapabilityOverrides, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { assistantItem, toolItem, userItem } from "../../../contracts/agent/testing/index.ts";
import type { SearchHit } from "../../../contracts/chat/index.ts";
import { Roster } from "../../../contracts/gateway/index.ts";
import { connectClient, newToken, sayHello } from "../../../contracts/gateway/node.ts";
import { startTestGateway } from "../../../contracts/gateway/testing/index.ts";
import { eventually, FakeTerminal, stopAfter, until, within } from "../../../lib/testing/index.ts";
import { sizeWords } from "../../../lib/text/index.ts";
import { localTime } from "../../../lib/time/index.ts";
import { type AgentView, type Model, NOTHING_READ, type Notice, type Place, processOutputKey, type Status } from "../../state/index.ts";
import {
  aChatServer,
  agentMember,
  agentView,
  aListing,
  aDm,
  aMessage,
  aModel,
  anAgent,
  aReceipt,
  aRoom,
  aSession,
  aThread,
  aThreadView,
  aWakeEntry,
  type FakeState,
  fakeState,
  homeEntries,
  inGroups,
  onThread,
  sessionView,
  startRig,
  workingView,
  zach,
} from "../../state/testing/index.ts";
import { agentsLevel, LATEST_MESSAGES, READ_ONLY_TAG, sessionLevel, threadLevel } from "../../view/index.ts";
import { type Drawing, type Screen, startDrawing } from "./index.ts";
import { ALL_KEYS, CLOSE_KEYS, KEYS_TITLE, QUIT_AGAIN, SEARCH_DETAIL, SELF, turnHint } from "./words.ts";

/** Lines of the screen as a person reads them: without styles, and without the spaces that pad them. */
const visible = (lines: string[]): string[] => lines.map((line) => stripTerminalSequences(line).trimEnd());

const scout = agentMember("scout");
const mechanic = agentMember("mechanic");
const scoutSays = (said: Partial<AgentView> = {}): Pick<Model, "agents"> => ({ agents: { [scout.id]: agentView(said) } });
const at = (hour: number, minute: number): number => new Date(2026, 9, 3, hour, minute).getTime();
const now = at(15, 0);

const UP = "\u001b[A";
const DOWN = "\u001b[B";
const LEFT = "\u001b[D";
const RIGHT = "\u001b[C";
const ENTER = "\r";
const BACKSPACE = "\u007f";
const ESC = "\u001b";
/** What a terminal that reports keys being let go sends when Left is, and when Esc is. */
const LEFT_RELEASED = "\u001b[1;1:3D";
const ESC_RELEASED = "\u001b[27;1:3u";
const TAB = "\t";
const CTRL_C = "\u0003";
const CTRL_G = "\u0007";
const CTRL_N = "\u000e";
const CTRL_L = "\u000c";
const CTRL_O = "\u000f";
const CTRL_T = "\u0014";
const CTRL_BACKSLASH = "\u001c";
/** A press and a release of the mouse's first button at a cell, a column and a row from 0, as a terminal reports them. */
const click = (column: number, row: number): string[] => [`\u001b[<0;${String(column + 1)};${String(row + 1)}M`, `\u001b[<0;${String(column + 1)};${String(row + 1)}m`];

interface Started {
  state: FakeState;
  terminal: FakeTerminal;
  drawing: Drawing;
  /** What the person sees now. */
  lines: () => string[];
  /** All of it as one string. */
  drawn: () => string;
  /** The level in front as it was drawn last. */
  screen: () => Screen | undefined;
}

function start(t: TestContext, model: Model, size: { columns?: number; rows?: number } = {}): Started {
  const state = fakeState(model);
  const terminal = new FakeTerminal(size.columns ?? 80, size.rows ?? 24);
  let drawn: Screen | undefined;
  const drawing = startDrawing({ state, terminal, now: () => now, quitWindowMs: 60_000, onDraw: (screen) => void (drawn = screen) });
  stopAfter(t, () => drawing.stop());
  const lines = (): string[] => visible(drawing.render());
  return { state, terminal, drawing, lines, drawn: () => lines().join("\n"), screen: () => drawn };
}

/** What was posted, of everything the drawing asked of the state. */
const sent = (state: FakeState): string[] => state.calls.filter((call) => call.startsWith("send "));

/** What the drawing asked of the state, but for reading an agent's page and home. */
const asked = (state: FakeState): string[] =>
  state.calls.filter((call) => !/^(page|folder|context|file|index|links|thumbnail)\b/.test(call));

/** Whether a line of the level furthest right holds `text` and nothing else. */
const shows = (lines: string[], text: string): boolean => lines.some((line) => line.split("│").at(-1)?.trim() === text);

const open = aThread("th_1", { preview: "Check the disk usage", updatedAt: at(14, 5) });
const conversation = (): Model =>
  onThread(
    "scout",
    open,
    aThreadView(open, [
      aMessage("msg_1", zach, "Check the disk usage", { sentAt: at(14, 5), receipts: [aReceipt("scout", "answered")] }),
      aMessage("msg_2", scout, "Disk is **43%** used.", { sentAt: at(14, 6) }),
      aMessage("msg_3", zach, "And the logs?", { sentAt: at(14, 7), receipts: [aReceipt("scout", "failed", "The model failed: nope")] }),
    ]),
  );

/** What a command in a thread does, as the views say it there. */
function lineOf(name: string, model: Model = conversation()): string {
  const found = threadLevel(model, { now, self: SELF })?.commands.find((command) => command.name === name);
  assert.ok(found, `${name} is a command`);
  return found.line;
}

/** Scout's list, with the person's two threads with it, the newer first, and nothing open in it. */
const second = aThread("th_2", { preview: "Rotate the logs", updatedAt: at(14, 30) });
const scoutsList = (parts: Partial<Model> = {}): Model =>
  aModel({
    open: { list: { kind: "agent", id: scout.id }, item: undefined },
    listing: aListing([anAgent("scout"), aChatServer()]),
    ...scoutSays(),
    dms: { [scout.id]: aDm("scout", [second, open]) },
    ...parts,
  });
/** That list with a thread open in it. */
const inThread = (threadId: string, parts: Partial<Model> = {}): Model => {
  const dm = { kind: "agent" as const, id: scout.id };
  return scoutsList({ open: { list: dm, item: { kind: "thread", place: dm, thread: threadId, side: undefined } }, ...parts });
};

test("several queued inputs take one line of the dock, and Ctrl+O lists the first of them", (t) => {
  const work = workingView([userItem("go")], { kind: "working" });
  for (let at = 1; at <= 40; at += 1) work.status.queued.push({ when: "next_turn", text: "", source: { kind: "process", command: `make part-${String(at)}`, state: "exited" } });
  const working = aThread("th_1", { preview: "go", working: [{ memberId: scout.id, since: now }] });
  const { terminal, drawn } = start(t, onThread("scout", working, undefined, { behind: { [scout.id]: work } }));

  assert.ok(drawn().includes("40 queued"));
  assert.ok(!drawn().includes("make part-"));
  terminal.type(CTRL_O);
  assert.deepEqual(drawn().match(/make part-\d+/g), ["make part-1", "make part-2", "make part-3", "make part-4"]);
  assert.ok(drawn().includes("36 more"));
});

test("the agent's page says what is not working when it is the only level on show", (t) => {
  const model = scoutsList({ gateway: { state: "down", why: { kind: "lost" } } });
  const { terminal, lines, screen } = start(t, model);
  terminal.type(UP);
  terminal.type(RIGHT);

  assert.equal(screen()?.kind, "page");
  const [lost] = agentsLevel(model, { now, self: SELF }).notes;
  assert.ok(lost !== undefined && lines().join(" ").replace(/\s+/g, " ").includes(lost), lines().join("\n"));
});

test("an agent's view of a room's thread says what is wrong with the agent", (t) => {
  const room = { kind: "room" as const, id: "ch_2" };
  const thread = aThread("th_1", { preview: "Check the disk usage" });
  const model = aModel({
    listing: aListing([anAgent("scout", "99.0.0"), aChatServer()]),
    ...scoutSays(),
    rooms: { ch_2: aRoom("ops", ["scout"], [thread]) },
    open: { list: room, item: { kind: "thread", place: room, thread: thread.id, side: scout.id } },
    thread: aThreadView(thread, []),
    behind: { [scout.id]: sessionView() },
  });
  const inThread = threadLevel(model, { now, self: SELF })?.notes ?? [];
  const [agent] = sessionLevel(model, { now, self: SELF })?.notes.filter((note) => !inThread.includes(note)) ?? [];
  assert.ok(agent !== undefined, "the session says something of the agent that the room's thread doesn't");

  const { lines } = start(t, model);
  assert.ok(lines().join(" ").replace(/\s+/g, " ").includes(agent), lines().join("\n"));
});

test("Right and Enter open what is chosen, a level at a time, and Left goes back", (t) => {
  const first = aModel({ listing: aListing([anAgent("scout"), aChatServer()]), dms: { [scout.id]: aDm("scout", [second, open]) } });
  const { terminal, state, screen } = start(t, first);
  assert.equal(screen()?.kind, "agents");

  terminal.type(RIGHT);
  assert.deepEqual(state.calls, [`select ${scout.id}`], "right opens the agent chosen");
  state.show(scoutsList());
  assert.equal(screen()?.kind, "threads");
  terminal.type(DOWN);
  terminal.type(ENTER);
  assert.deepEqual(asked(state).at(-1), "open th_1", "enter opens a row as right does, here the second");
  state.show(inThread("th_1"));
  assert.equal(screen()?.kind, "thread");

  terminal.type(LEFT);
  terminal.type(LEFT_RELEASED);
  assert.equal(screen()?.kind, "threads", "left goes back a level, once for one press");
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "agents");
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "agents", "and goes no further than the first");
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "threads", "the list opened is the one that was open, with what was open in it");
  terminal.type(RIGHT);
  assert.equal(asked(state).at(-1), "open th_1", "and the row chosen is the one that was open");
});

test("Left moves through what is typed in a thread before it goes back, and what was typed stays with its thread", (t) => {
  const { terminal, state, lines, screen } = start(t, inThread("th_1"));
  terminal.type("hi");
  terminal.type(LEFT);
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "thread", "left crossed what was typed");
  terminal.type("oh ");
  assert.ok(shows(lines(), "oh hi"), "up to its start");
  for (const _ of "oh ") terminal.type(LEFT);
  assert.equal(screen()?.kind, "thread");
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "threads", "from its start, left goes back");

  // Another thread has its own input, and coming back to this one finds what was typed in it.
  state.show(inThread("th_2"));
  assert.equal(screen()?.kind, "thread");
  assert.ok(!lines().some((line) => line.includes("oh hi")), "the other thread's input is empty");
  terminal.type("for the other");
  state.show(inThread("th_1"));
  assert.ok(shows(lines(), "oh hi"), "the first thread's draft is back");
  state.show(inThread("th_2"));
  assert.ok(shows(lines(), "for the other"));
  assert.deepEqual(sent(state), [], "and nothing was sent");
});

test("Esc goes back from a thread whatever is typed, and what was typed is there when the thread is opened again", (t) => {
  const { terminal, state, lines, screen } = start(t, inThread("th_1"));
  terminal.type("half a line");
  terminal.type(LEFT);
  terminal.type(ESC);
  assert.equal(screen()?.kind, "threads", "esc went back with the cursor in the middle of what was typed");

  state.show(inThread("th_2"));
  assert.ok(!lines().some((line) => line.includes("half a line")), "another thread's input is empty");
  state.show(inThread("th_1"));
  assert.ok(shows(lines(), "half a line"), "and the first thread's is as it was left");
  terminal.type(ESC);
  terminal.type(ESC);
  assert.equal(screen()?.kind, "agents", "from a list, esc goes back to the agents and rooms");
  assert.deepEqual(sent(state), [], "and nothing was sent");
});

test("Tab is the other view of where you are: chat, observe or files on an agent's list, and in a thread each agent's view in turn", (t) => {
  const rooms = { ch_2: aRoom("ops", ["scout", "mechanic"], [aThread("th_9", { preview: "the bench", channelId: "ch_2" })]) };
  const elsewhere = aSession("th_9", { place: { kind: "room", room: "ops", thread: { name: "the bench" } } });
  const { terminal, state, lines, screen } = start(t, scoutsList({ rooms, ...scoutSays({ sessions: [elsewhere] }) }), { columns: 100 });
  const drawn = (): string => lines().join("\n");
  assert.ok(!drawn().includes("the bench") && drawn().includes("Rotate the logs"), "the person's threads with the agent");
  terminal.type(TAB);
  assert.ok(drawn().includes("the bench") && !drawn().includes("Rotate the logs"), "everything else it takes part in");
  terminal.type(TAB);
  assert.equal(screen()?.kind, "files", "its home");
  terminal.type(TAB);
  assert.ok(!drawn().includes("the bench") && drawn().includes("Rotate the logs"), "and the person's again");

  state.show(scoutsList({ rooms, ...scoutSays({ sessions: [elsewhere], harness: { kind: "agy", permissions: "auto", cwd: "/home/zach/agy" } }) }));
  terminal.type(TAB);
  assert.ok(drawn().includes("the bench") && !drawn().includes("Rotate the logs"), "external-harness agent switches to observe tab");
  terminal.type(TAB);
  assert.ok(!drawn().includes("the bench") && drawn().includes("Rotate the logs"), "returns to chat tab without a files tab");
  assert.equal(screen()?.kind, "threads");

  // In a thread of the room, Tab puts each agent's view of the session behind it on show in turn, and the conversation back.
  const room = { kind: "room" as const, id: "ch_2" };
  const behind = { [scout.id]: sessionView({ items: [userItem("scout was shown this")] }), [mechanic.id]: sessionView({ items: [userItem("mechanic was shown this")] }) };
  const listing = aListing([anAgent("scout"), anAgent("mechanic"), aChatServer()]);
  const side = (agent: string | undefined): Model =>
    aModel({ listing, rooms, behind, open: { list: room, item: { kind: "thread", place: room, thread: "th_9", side: agent } } });
  const tabSays = (at: number): string => turnHint(2, at).join(" ");
  state.show(side(undefined));
  assert.equal(screen()?.kind, "thread");
  assert.ok(drawn().includes(tabSays(0)), drawn());
  terminal.type(TAB);
  assert.equal(state.calls.at(-1), "turn over");
  state.show(side(mechanic.id));
  assert.ok(drawn().includes("mechanic was shown this") && drawn().includes(tabSays(1)), drawn());
  terminal.type(TAB);
  state.show(side(scout.id));
  assert.ok(drawn().includes("scout was shown this") && drawn().includes(tabSays(2)), drawn());
  assert.ok(lines().some((line) => line.includes("─") && !line.includes("scout")), "the input stays under the agent's view");
  terminal.type("a word");
  assert.ok(shows(lines(), "a word"));
  terminal.type(TAB);
  state.show(side(undefined));
  assert.ok(drawn().includes(tabSays(0)));
  assert.deepEqual(state.calls.filter((call) => call === "turn over").length, 3);
});

test("the levels stand side by side as the width allows, and Ctrl+\\ puts them back to one at a time and back", (t) => {
  const model = inThread("th_1", { thread: aThreadView(open, [aMessage("msg_1", scout, "the disk is fine", { sentAt: at(14, 6) })]) });
  const { terminal, lines, screen } = start(t, model);
  const onShow = (): { agents: boolean; list: boolean; thread: boolean } => {
    const drawn = lines().join("\n");
    return { agents: drawn.includes("agents ┈"), list: drawn.includes("Rotate the logs"), thread: drawn.includes("the disk is fine") };
  };
  const sized = (columns: number): void => {
    terminal.columns = columns;
    lines();
  };

  assert.deepEqual(onShow(), { agents: false, list: false, thread: true }, "one at a time under 96 columns");
  assert.equal(screen()?.levels, 1);
  sized(96);
  assert.deepEqual(onShow(), { agents: false, list: true, thread: true }, "two from 96");
  terminal.type(ESC);
  terminal.type(ESC);
  assert.ok(onShow().agents && !onShow().thread, "but the agents and rooms have the whole window");
  assert.equal(screen()?.levels, 1);
  terminal.type(RIGHT);
  terminal.type(RIGHT);
  sized(128);
  assert.deepEqual(onShow(), { agents: true, list: true, thread: true }, "three from 128");

  terminal.type(CTRL_BACKSLASH);
  assert.deepEqual(onShow(), { agents: false, list: false, thread: true }, "Ctrl+\\ puts them back to one at a time");
  terminal.type(LEFT);
  assert.deepEqual(onShow(), { agents: false, list: true, thread: false }, "the level the keys are in");
  terminal.type(CTRL_BACKSLASH);
  assert.deepEqual(onShow(), { agents: true, list: true, thread: true }, "and back");
  assert.equal(screen()?.kind, "threads", "with the keys where they were");
});

test("Ctrl+G opens the list of every key, and Esc closes it before it goes back", (t) => {
  const { terminal, state, lines, screen } = start(t, inThread("th_1"));
  const listed = (): boolean => {
    const drawn = lines().join("\n");
    return lines().some((line) => line.includes(KEYS_TITLE) && line.includes(CLOSE_KEYS.join(" "))) && ALL_KEYS.every(([group]) => drawn.includes(group));
  };
  terminal.type("kept");
  terminal.type(CTRL_G);
  assert.ok(listed(), lines().join("\n"));
  terminal.type("x");
  terminal.type(ENTER);
  assert.deepEqual(state.calls, [], "while it is open, the keys act on nothing behind it");
  terminal.type(ESC);
  assert.ok(!listed(), "esc closed it");
  assert.equal(screen()?.kind, "thread", "and only closed it");
  assert.ok(shows(lines(), "kept"));
  terminal.type(ESC);
  assert.equal(screen()?.kind, "threads", "the next esc goes back");
  assert.deepEqual(state.calls, []);
});

test("a click chooses a row, and opens it", (t) => {
  const first = aModel({ listing: aListing([anAgent("mechanic"), anAgent("scout"), aChatServer()]) });
  const { terminal, state, lines } = start(t, first);
  const row = lines().findIndex((line) => line.trim().startsWith("scout"));
  assert.ok(row > 0);
  for (const each of click(4, row)) terminal.type(each);
  assert.deepEqual(state.calls, [`select ${scout.id}`]);
});

test("a slash opens the list of commands, which typing narrows and Esc closes", async (t) => {
  const { terminal, state, drawn, lines, screen } = start(t, conversation());
  // The list cuts a long description to the width it has.
  const statusLine = lineOf("/status").slice(0, 40);

  terminal.type("/");
  await until(() => drawn().includes(lineOf("/stop")) && drawn().includes(statusLine), "the list of both kinds of command");
  terminal.type("sto");
  await until(() => !drawn().includes(statusLine), "the list to narrow");
  assert.ok(drawn().includes(lineOf("/stop")));
  terminal.type("x");
  await until(() => !drawn().includes(lineOf("/stop")), "the list to close, since nothing matches");
  terminal.type(BACKSPACE);
  await until(() => drawn().includes(lineOf("/stop")), "the list to open again");

  terminal.type(ESC);
  assert.ok(!drawn().includes(lineOf("/stop")), "escape closes the list");
  assert.ok(shows(lines(), "/sto"), "and leaves the text as it was");
  assert.deepEqual(state.calls, [], "without leaving the thread");
  assert.equal(screen()?.kind, "thread");
  terminal.type(ESC);
  assert.equal(screen()?.kind, "threads", "the next escape goes back");
  assert.deepEqual(state.calls, []);
});

test("Enter acts on the command chosen in the list, and Tab only puts it in the editor", async (t) => {
  // A session behind the thread, which Tab would turn over to if the list did not have it.
  const { terminal, state, drawn, lines } = start(t, { ...conversation(), behind: { [scout.id]: sessionView() } });

  terminal.type("/st");
  await until(() => drawn().includes(lineOf("/stop")), "the list of commands");
  terminal.type(DOWN);
  terminal.type(ENTER);
  assert.deepEqual(state.calls, ["write /stop"], "enter completes the chosen command and writes it");
  assert.ok(!drawn().includes(lineOf("/stop")), "and closes the list");

  terminal.type("/sta");
  await until(() => drawn().includes(lineOf("/status").slice(0, 40)), "the list of commands");
  terminal.type(TAB);
  assert.deepEqual(state.calls, ["write /stop"], "tab acts on nothing");
  assert.ok(shows(lines(), "/status"), "it puts the command in the editor");
  terminal.type(ENTER);
  assert.deepEqual(state.calls, ["write /stop", "write /status"], "and enter writes it");
});

test("/status shows a block for the person alone, which goes once a message is sent or the thread is left", { timeout: 30_000 }, async (t) => {
  const rig = await startRig(t, { now: () => now });
  const thread = await rig.thread("scout", "go");
  const terminal = new FakeTerminal(100, 30);
  const drawing = startDrawing({ state: rig.state, terminal, now: () => now, quitWindowMs: 60_000 });
  stopAfter(t, () => drawing.stop());
  const drawn = (): string => visible(drawing.render()).join("\n");
  const seen = (text: string): Promise<void> => until(() => drawn().includes(text), `the screen to show ${text}`);
  const posted = async (): Promise<(string | null)[]> => (await (await rig.person()).read(thread.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null));
  /** The header of the block `/status` shows, as the views word it. */
  const header = async (): Promise<string> => {
    const model = await rig.until((each) => each.status !== undefined, "the reading");
    const block = threadLevel(model, { now, self: SELF })?.status;
    assert.ok(block);
    return block.header;
  };
  await rig.until((model) => model.open.list !== undefined, "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => model.thread?.messages.length === 1, "the thread");

  terminal.type("/status");
  terminal.type(ENTER);
  const shown = await header();
  await seen(shown);
  assert.ok(drawn().includes(localTime(now)), "when it was read");
  assert.deepEqual(await posted(), ["go"], "nothing was posted");

  terminal.type("hello");
  terminal.type(ENTER);
  await until(() => !drawn().includes(shown), "the reading to go when a message is sent");
  assert.deepEqual(await posted(), ["go", "hello"]);

  terminal.type("/status");
  terminal.type(ENTER);
  await seen(await header());
  terminal.type(LEFT);
  // The thread is the newest of the agent's list, and so the row chosen.
  rig.state.openThread(thread.id);
  await seen("hello");
  assert.ok(!drawn().includes(shown), "the reading is gone once the thread has been opened again");
});

const SMALL = { provider: "local", id: "small-model" };
const BIG = { provider: "local", id: "big-model" };
const TWO_MODELS = [{ ...BIG, name: "Big Model" }, { ...SMALL, name: "Small Model" }];
const ON_SMALL = scoutSays({ defaultModel: { ...SMALL, fromHome: true } });

test("/model and a space lists default and the agent's models, and choosing one posts the command", async (t) => {
  const { terminal, state, drawn } = start(t, { ...conversation(), ...ON_SMALL });
  state.answers.models = TWO_MODELS;

  terminal.type("/model");
  await until(() => drawn().includes(lineOf("/model")), "the command's line");
  terminal.type(" ");
  await until(() => drawn().includes("local/big-model"), "the list of models");
  assert.ok(drawn().includes("local/small-model"));
  assert.match(drawn(), /default.*local\/small-model/, "default says which model it is");
  assert.ok(drawn().indexOf("default") < drawn().indexOf("local/big-model"), "and comes first");
  terminal.type("big");
  await until(() => !drawn().includes("local/small-model"), "the list to narrow");
  terminal.type(ENTER);

  assert.deepEqual(state.calls, ["write /model local/big-model"], "it is written whole");
});

test("a model can be chosen in a thread not started yet", async (t) => {
  const dm = { kind: "agent" as const, id: scout.id };
  const unstarted = aModel({
    open: { list: dm, item: { kind: "thread", place: dm, thread: undefined, side: undefined } },
    listing: aListing([anAgent("scout"), aChatServer()]),
    ...ON_SMALL,
  });
  const { terminal, state, drawn } = start(t, unstarted);
  state.answers.models = TWO_MODELS;

  terminal.type("/model big");
  await until(() => drawn().includes("local/big-model"), "the list of models");
  terminal.type(ENTER);
  assert.deepEqual(state.calls, ["write /model local/big-model"]);
});

test("a model typed whole and followed at once by Enter is the model chosen", async (t) => {
  const { terminal, state, drawn } = start(t, { ...conversation(), ...ON_SMALL });
  state.answers.models = TWO_MODELS;

  terminal.type("/model ");
  await until(() => drawn().includes("local/small-model"), "the list of models");
  terminal.type("local/big-model");
  terminal.type(ENTER);

  assert.deepEqual(state.calls, ["write /model local/big-model"], "the list still had default chosen, which no longer fit what was typed");
});

test("in a room the list of commands says how /model is written there", async (t) => {
  const inRoom = aThread("th_2", { preview: "go" });
  const ops = { kind: "room" as const, id: "ch_2" };
  const room = aModel({
    open: { list: ops, item: { kind: "thread", place: ops, thread: "th_2", side: undefined } },
    listing: aListing([anAgent("scout"), aChatServer()]),
    rooms: { ch_2: aRoom("ops", ["scout"], [inRoom]) },
  });
  const { terminal, drawn } = start(t, room);
  const model = lineOf("/model", room);
  assert.notEqual(model, lineOf("/model"), "its line is the room's, which says how to write it there");

  terminal.type("/");
  // The list cuts a line to the width it has.
  await until(() => drawn().includes(model.slice(0, 30)), "the list of commands, with /model among them");
});

test("in a room an @ lists its agents, which typing narrows, and Enter puts the one chosen in the editor", async (t) => {
  const inRoom = aThread("th_2", { preview: "go" });
  const ops = { kind: "room" as const, id: "ch_2" };
  const room = aModel({
    open: { list: ops, item: { kind: "thread", place: ops, thread: "th_2", side: undefined } },
    listing: aListing([anAgent("scout"), aChatServer()]),
    rooms: { ch_2: aRoom("ops", ["scout", "mechanic"], [inRoom]) },
  });
  const { terminal, state, drawn, lines } = start(t, room);

  terminal.type("ask @");
  await until(() => drawn().includes("@scout") && drawn().includes("@mechanic"), "the room's agents");
  assert.match(drawn(), /@mechanic\s+offline/, "an agent that isn't running says so");
  terminal.type("me");
  await until(() => !drawn().includes("@scout"), "the list to narrow");
  terminal.type(ENTER);
  assert.deepEqual(state.calls, [], "enter sends nothing");
  assert.ok(shows(lines(), "ask @mechanic"), "it puts the mention in the editor");

  terminal.type("to look");
  terminal.type(ENTER);
  assert.deepEqual(state.calls, ["write ask @mechanic to look"]);
});

test("an agent chosen after @ takes the place of the whole mention the cursor is in, and one who left the room isn't put in", async (t) => {
  const inRoom = aThread("th_2", { preview: "go" });
  const ops = { kind: "room" as const, id: "ch_2" };
  const room = (agents: string[]): Model =>
    aModel({
      open: { list: ops, item: { kind: "thread", place: ops, thread: "th_2", side: undefined } },
      listing: aListing([anAgent("scout"), aChatServer()]),
      rooms: { ch_2: aRoom("ops", agents, [inRoom]) },
    });
  const { terminal, state, drawn, lines } = start(t, room(["scout", "mechanic"]));

  terminal.type("ask @scout tomorrow");
  for (const _ of "out tomorrow") terminal.type(LEFT);
  terminal.type(BACKSPACE);
  await until(() => drawn().includes("@scout"), "the list, with the cursor in @scut");
  terminal.type(ENTER);
  assert.ok(shows(lines(), "ask @scout tomorrow"), "the whole mention is replaced, and what follows it kept");

  for (const _ of "tomorrow") terminal.type(RIGHT);
  terminal.type(" and @me");
  await until(() => drawn().includes("@mechanic"), "the list");
  state.show(room(["scout"]));
  terminal.type(ENTER);
  assert.ok(shows(lines(), "ask @scout tomorrow and @me"), "an agent no longer in the room is not put in");
  assert.deepEqual(state.calls, []);
});

test("Esc and Left go back from a thread where the agent is working, and stop nothing", (t) => {
  const busy = aThread("th_1", { preview: "go", working: [{ memberId: scout.id, since: now }] });
  const model = onThread("scout", busy, aThreadView(busy, []), {
    behind: { [scout.id]: workingView([userItem("go"), toolItem("bash", { args: { command: "ls" } })], { kind: "tool", name: "bash" }) },
  });
  const { terminal, state, drawn, screen } = start(t, model, { columns: 100 });
  const shown = screen();
  assert.ok(shown?.kind === "thread" && shown.working !== undefined && drawn().includes(shown.working), "the dock has the line that says the agent is working");

  terminal.type(ESC);
  terminal.type(ESC_RELEASED);
  assert.equal(screen()?.kind, "threads", "a press is one press, whether or not the terminal reports the key being let go");
  terminal.type(RIGHT);
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "threads");

  assert.deepEqual(state.calls, ["open th_1"], "and nothing is stopped");
});

test("Ctrl+O shows tool calls in full and Ctrl+T the thinking, and each press again puts it back", (t) => {
  const thinking = Array.from({ length: 6 }, (_, index) => `thought ${String(index + 1)}`).join("\n");
  const output = Array.from({ length: 20 }, (_, index) => `line ${String(index + 1)}`).join("\n");
  const work = workingView(
    [
      userItem("go"),
      assistantItem("Looking.", { thinking, ended: "called_tools" }),
      toolItem("bash", { args: { command: "ls", timeout: 30 }, status: "done", output }),
    ],
    { kind: "working" },
  );
  const working = aThread("th_1", { preview: "go", working: [{ memberId: scout.id, since: now }] });
  const dm = { kind: "agent" as const, id: scout.id };
  const where = {
    "work in your DM thread": onThread("scout", working, undefined, { behind: { [scout.id]: work } }),
    "an agent's view of a thread": onThread("scout", working, undefined, {
      open: { list: dm, item: { kind: "thread", place: dm, thread: working.id, side: scout.id } },
      behind: { [scout.id]: work },
    }),
  };

  for (const [shown, model] of Object.entries(where)) {
    const { terminal, drawn } = start(t, model, { rows: 60 });

    assert.doesNotMatch(drawn(), /thought 1\b|line 1\b|timeout/, `${shown}: brief to begin with`);
    assert.match(drawn(), /thought 6\b/);
    assert.match(drawn(), /line 20\b/);

    terminal.type(CTRL_O);
    assert.match(drawn(), /line 1\b/, shown);
    assert.match(drawn(), /"timeout": 30/);
    assert.doesNotMatch(drawn(), /thought 1\b/, `${shown}: only the tool call changed`);
    terminal.type(CTRL_O);
    assert.doesNotMatch(drawn(), /line 1\b|timeout/, shown);

    terminal.type(CTRL_T);
    assert.match(drawn(), /thought 1\b/, shown);
    assert.doesNotMatch(drawn(), /line 1\b/, `${shown}: only the thinking changed`);
    terminal.type(CTRL_T);
    assert.doesNotMatch(drawn(), /thought 1\b/, shown);
  }
});

test("a text the state does not take comes back to the editor, ahead of anything typed since", async (t) => {
  const { terminal, state, lines } = start(t, conversation());
  state.answers.write = false;

  terminal.type("will not go");
  terminal.type(ENTER);
  await until(() => shows(lines(), "will not go"), "the message to come back to the editor");

  terminal.type("!");
  terminal.type(ENTER);
  await until(() => shows(lines(), "will not go!"), "the message to come back again, with what was typed since");
});

test("Ctrl+C clears what is typed, and only a second press quits", async (t) => {
  const { terminal, drawing, lines } = start(t, conversation());
  let left = false;
  void drawing.left.then(() => {
    left = true;
  });

  terminal.type("some text");
  terminal.type(CTRL_C);
  await until(() => lines().at(-1)?.trim() === QUIT_AGAIN, "the line that says another press quits");

  assert.doesNotMatch(lines().join("\n"), /some text/);
  assert.equal(left, false, "the first press did not quit");
  terminal.type(CTRL_C);
  await drawing.left;

  assert.equal(left, true);
});

test("a screen where nothing works is not drawn again for nothing, and one where an agent works keeps moving", async (t) => {
  // The test moves the clock, so that what moves, and the drawing it asks for, run when the test says and not before.
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  stopAfter(t, () => t.mock.timers.reset());
  const quiet = scoutsList();
  const { state, terminal } = start(t, quiet);
  /** Run what waits for the next turn of the event loop, which is where a request to draw goes first. */
  const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  /** Let `ms` pass, and then draw what was asked for meanwhile, which waits a few milliseconds of its own. */
  const pass = async (ms: number): Promise<void> => {
    await turn();
    t.mock.timers.tick(ms);
    await turn();
    t.mock.timers.tick(50);
    await turn();
  };
  const frames = (): number => terminal.written.filter((each) => each.includes("\u001b[?2026h")).length;
  await pass(10_000);
  const before = frames();
  await pass(2_000);
  assert.equal(frames(), before, "nothing is drawn again while nothing changes");

  state.show(scoutsList({ dms: { [scout.id]: aDm("scout", [aThread("th_1", { preview: "go", working: [{ memberId: scout.id, since: now }] })]) } }));
  await pass(100);
  const working = frames();
  for (let step = 0; step < 10; step += 1) await pass(200);
  assert.ok(frames() >= working + 10, "while an agent works, its lantern moves");
});

test("nothing drawn is wider than the terminal, however narrow or wide, whatever the characters", (t) => {
  const model = onThread(
    "scout",
    aThread("th_1", { preview: "日本語のとても長い題名です 🦐🦐🦐", working: [{ memberId: scout.id, since: now }] }),
    aThreadView(open, [
      aMessage("msg_1", zach, "日本語 ".repeat(30) + "averyveryveryveryveryveryverylongwordwithoutanyspacesatall".repeat(3), { sentAt: at(14, 5) }),
      aMessage("msg_2", scout, "| a | b |\n|---|---|\n| 1111111111111111111 | 2222222222222222222 |\n\n```\nlong code line long code line long code line long code line\n```", { sentAt: at(14, 6) }),
    ]),
    {
      behind: {
        [scout.id]: workingView([
          userItem("go"),
          toolItem("bash", { args: { command: "echo " + "x".repeat(200) }, output: "y".repeat(300) }),
          assistantItem("🦐".repeat(60), { streaming: true }),
        ]),
      },
      notice: { kind: "not-sent", problem: { said: "日本語".repeat(20) } },
    },
  );
  const { drawing, state, terminal } = start(t, model);
  const fits = (): void => {
    for (const width of [12, 20, 33, 80, 100, 150, 220]) {
      terminal.columns = width;
      for (const line of drawing.render()) assert.ok(visibleWidth(line) <= width, `${String(visibleWidth(line))} > ${String(width)}: ${line}`);
    }
  };
  fits();

  const place = { kind: "room" as const, room: "日本語のとても長い部屋", thread: { name: "averyveryveryverylongthreadnamewithoutanyspacesatall".repeat(2) } };
  const sessions = [aSession("th_2", { place, working: true })];
  const agent = { kind: "agent" as const, id: scout.id };
  const busy30: Partial<Model> = {
    ...scoutSays({
      sessions,
      processes: [{ id: "proc_1", threadId: "th_1", command: "curl " + "x".repeat(120), startedAt: at(14, 40) }],
      watches: [{ id: "w_1", fromThread: "th_1", onAgent: mechanic.id, onAgentName: "mechanic", toThread: "th_2", startedAt: at(14, 50) }],
      onceTriggers: [{ id: "once_1", threadId: "th_1", askedAt: at(14, 0), due: at(17, 0), prompt: "日本語 ".repeat(20) }],
      triggers: [{ name: "nightly", schedule: { cron: "0 3 * * *", timezone: "UTC" }, thread: "th_1", on: false, next: null, last: null, lastCheck: null }],
    }),
    processOutputs: { [processOutputKey(scout.id, "proc_1")]: { value: { output: "out ".repeat(50), truncated: false } } },
  };
  state.show({ ...model, ...busy30, open: { list: agent, item: undefined } });
  fits();
  terminal.type(TAB);
  fits();
  state.show({ ...model, ...busy30, open: { list: agent, item: { kind: "thread", place: agent, thread: "th_1", side: undefined } } });
  fits();
  state.show({ ...model, ...busy30, open: { list: agent, item: { kind: "thread", place: agent, thread: "th_1", side: scout.id } } });
  fits();
  terminal.type(CTRL_O);
  terminal.type(CTRL_T);
  terminal.type(CTRL_G);
  fits();
});

test("text from other members and from tools can't reach the terminal, wherever it appears", async (t) => {
  const ESC_ = "\u001b";
  const hostile = `${ESC_}]0;pwned\u0007${ESC_}[999;999H${ESC_}[2J${ESC_}]52;c;cHduZWQ=\u0007${ESC_}[31mred\u009b6n\rover`;
  const stranger = { id: "mem_evil", kind: "person" as const, name: `Evil${hostile}` };
  const thread = aThread("th_1", { name: `Name${hostile}`, preview: `Preview${hostile}`, working: [{ memberId: scout.id, since: now }] });
  const others = [agentMember(`lurker${hostile}`), agentMember(`mechanic${hostile}`)];
  const sessions = [
    aSession("th_9", { place: { kind: "dm", with: { name: `mechanic${hostile}`, kind: "agent" }, thread: { name: `thread${hostile}` } } }),
    aSession(`th_2${hostile}`, { place: { kind: "room", room: `ops${hostile}`, thread: { name: null } }, working: true }),
  ];
  const work = workingView(
    [
      userItem(`shown${hostile}`),
      assistantItem(`answer${hostile}`, { thinking: `thinking${hostile}`, streaming: true }),
      toolItem(`tool${hostile}`, { args: { command: `echo ${hostile}` }, output: `output${hostile}`, notes: [`note${hostile}`] }),
    ],
    { kind: "tool", name: `tool${hostile}` },
  );
  work.status.queued.push({ when: "next_step", text: `queued${hostile}`, source: null });
  const said: Partial<AgentView> = {
    sessions,
    processes: [{ id: `proc${hostile}`, threadId: "th_1", command: `bg${hostile}`, startedAt: now }],
    watches: [{ id: "w_1", fromThread: "th_1", onAgent: mechanic.id, onAgentName: `watched${hostile}`, toThread: "th_9", startedAt: now }],
    onceTriggers: [{ id: "once_1", threadId: "th_1", askedAt: now, due: now, prompt: `once${hostile}` }],
    refusal: `refused${hostile}`,
  };
  const model = onThread(
    "scout",
    thread,
    aThreadView(thread, [
      aMessage("msg_1", stranger, `text${hostile}`, { receipts: [aReceipt("scout", "failed", `detail${hostile}`)] }),
      aMessage("msg_2", scout, `reply [a link](https://evil.example/${hostile}) ${hostile}`, {
        reactions: [{ emoji: `\u{1F44D}${hostile}`, memberIds: [stranger.id] }],
      }),
      aWakeEntry("wake_3", scout, {
        kind: "process",
        id: `proc${hostile}`,
        command: `cmd${hostile}`,
        state: "exited",
        code: 1,
        afterMs: 5000,
        at: now,
        output: `tail${hostile}`,
      }),
    ]),
    {
      me: { ...zach, name: `zach${hostile}` },
      behind: { [scout.id]: work },
      ...scoutSays(said),
      listing: aListing([anAgent("scout", `1.0${hostile}`), aChatServer(`3.0${hostile}`)], `2.0${hostile}`),
      rooms: { ch_2: aRoom(`ops${hostile}`, ["scout"], [thread]) },
      readOnly: {
        ch_3: { channel: { id: "ch_3", kind: "dm" as const, name: "x", members: others }, threads: [thread], unread: {}, muted: [], wrote: undefined },
        ch_4: { channel: { id: "ch_4", kind: "room" as const, name: `lab${hostile}`, members: others }, threads: [thread], unread: {}, muted: [], wrote: undefined },
      },
      notice: { kind: "not-sent", problem: { said: `said${hostile}` } },
    },
  );
  const used = { provider: `provider${hostile}`, id: `model${hostile}` };
  const statuses: Record<"agent" | "room", Status> = {
    agent: {
      at: now,
      about: {
        kind: "agent",
        name: "scout",
        running: true,
        version: `1.0${hostile}`,
        reached: true,
        harness: false,
        doing: { kind: "retrying", error: `error${hostile}` },
        session: {
          queued: 1,
          model: used,
          own: true,
          defaultModel: { provider: `home${hostile}`, id: `default${hostile}` },
          effort: null,
          usage: { input: 1, output: 2, cost: 0.5 },
          failure: { reason: "other", detail: `why${hostile}` },
          onceTriggers: [{ id: "once_1", threadId: "th_1", askedAt: now, due: now, prompt: `wake${hostile}` }],
        },
        processes: [],
        watches: [],
        standingTriggers: [],
        othersWorking: 1,
      },
    },
    room: {
      at: now,
      about: {
        kind: "room",
        agents: [{ name: `lurker${hostile}`, running: true, working: true }],
        processes: [],
        watches: [],
        onceTriggers: [{ agent: `lurker${hostile}`, trigger: { id: "once_2", threadId: "th_1", askedAt: now, due: now, prompt: `later${hostile}` } }],
        standingTriggers: [],
      },
    },
  };
  const notices: Notice[] = [
    { kind: "no-command", written: `/path${hostile}`, commands: [`/stop${hostile}`] },
    { kind: "no-member", written: `@scuot${hostile}` },
    { kind: "model-is", model: used, own: true, defaultModel: used },
    { kind: "model-unstarted", defaultModel: used },
    { kind: "not-shown", what: "model", problem: { down: { kind: "unreachable", message: `agent${hostile}` } } },
  ];
  const dm = { kind: "agent" as const, id: scout.id };
  const room = { kind: "room" as const, id: "ch_2" };
  // Wide enough that every level is on show at once.
  const { terminal, drawing, state } = start(t, model, { columns: 150, rows: 50 });

  const drawn = [...drawing.render()];
  const show = (next: Model): void => {
    state.show(next);
    drawn.push(...drawing.render());
  };
  const inThread = (place: Place, side?: string): Model["open"] => ({
    list: place.kind === "room" ? place : dm,
    item: { kind: "thread", place, thread: "th_1", side },
  });
  show({ ...model, open: { list: dm, item: undefined } });
  show({ ...model, open: inThread(dm, scout.id) });
  show({ ...model, open: inThread(dm), status: statuses.agent });
  show({ ...model, open: { list: room, item: undefined } });
  show({ ...model, open: inThread(room), status: statuses.room });
  show({ ...model, open: { list: { kind: "read-only", id: "ch_4" }, item: undefined } });
  show({ ...model, open: inThread({ kind: "read-only", id: "ch_3" }) });
  show({
    ...model,
    chat: { state: "down", why: { kind: "unreachable", message: `chat${hostile}` } },
    ...scoutSays({ ...said, link: { state: "down", why: { kind: "unreachable", message: `gone${hostile}` } } }),
    behind: { [scout.id]: { ...work, reached: false } },
  });
  for (const notice of notices) show({ ...model, notice });
  // The list `/model` opens has what the agent calls its models.
  show({ ...model, notice: undefined, ...scoutSays({ ...said, defaultModel: { ...used, fromHome: false } }) });
  state.answers.models = [{ ...used, name: `Gemma${hostile}` }];
  terminal.type("/model ");
  await until(() => visible(drawing.render()).join("\n").includes("Gemma"), "the list of models");
  drawn.push(...drawing.render());
  show({ ...model, open: { list: undefined, item: undefined } });
  await until(() => terminal.output().includes("Evil"), "the terminal to be written");

  // Styles are the console's own, and so are pi-tui's markers of where the cursor is and the ends of its links. Once those are taken out, nothing but text is left.
  const own = new RegExp("\\u001b\\[[0-9;:]*m|\\u001b_pi:[^\\u0007]*\\u0007|\\u001b\\]8;;\\u0007", "g");
  const text = drawn.join("\n").replace(own, "");
  assert.doesNotMatch(text, new RegExp("[\\u0000-\\u0009\\u000b-\\u001f\\u007f-\\u009f]"));
  for (const wanted of ["Evil", "text", "detail", "reply", "\u{1F44D}", "answer", "thinking", "output", "note", "said", "shown", "queued", "mechanic", "thread", "refused", "ops", "lab", "lurker", "later", "scuot", "Gemma"]) {
    assert.ok(text.includes(wanted), wanted);
  }
  // A tool's arguments show as JSON, where the payload's words are harmless text. Its sequences must never arrive as sequences.
  const written = terminal.output();
  for (const sequence of [`${ESC_}]0;pwned`, `${ESC_}[999;999H`, `${ESC_}]52;c;cHduZWQ`, "\u009b6n"]) {
    assert.ok(!written.includes(sequence), `${JSON.stringify(sequence)} reached the terminal`);
  }
});

test("a link in a message shows where it goes instead of hiding it", (t) => {
  setCapabilityOverrides({ hyperlinks: true });
  const thread = aThread("th_1", { preview: "x" });
  const model = onThread("scout", thread, aThreadView(thread, [aMessage("msg_1", scout, "see [the bank](https://evil.example/login)")]));
  const { drawing, terminal } = start(t, model, { columns: 120 });

  const text = drawing.render().join("\n");

  assert.doesNotMatch(text, /\u001b\]8;;[^\u0007]/);
  assert.doesNotMatch(terminal.output(), /\u001b\]8;;[^\u0007]/);
  assert.match(visible(drawing.render()).join("\n"), /the bank \(https:\/\/evil\.example\/login\)/);
});

test("a link in an agent's message to a file of its home is followed by the file's path", (t) => {
  const thread = aThread("th_1", { preview: "x" });
  const model = onThread("scout", thread, aThreadView(thread, [aMessage("msg_1", scout, "see [the notes](vault/fog.md) and [why](#why)")]));
  const { drawn } = start(t, model, { columns: 120 });
  assert.match(drawn(), /the notes \(vault\/fog\.md\) and why \(#why\)/);
});

test("the draft in the editor survives losing chat and the agent, and finding them again", (t) => {
  const { terminal, state, lines } = start(t, conversation());
  terminal.type("half a thought");

  state.show({ ...conversation(), chat: { state: "down", why: { kind: "lost" } }, ...scoutSays({ link: { state: "down", why: { kind: "lost" } } }) });
  assert.ok(!shows(lines(), "half a thought"), "the input goes while chat is lost");
  state.show(conversation());

  assert.ok(shows(lines(), "half a thought"));
});

test("a receipt adds nothing under a message the agent answered or kept silent about", (t) => {
  const said = (receipts: ReturnType<typeof aReceipt>[]): Model =>
    onThread("scout", open, aThreadView(open, [aMessage("msg_1", zach, "Check the disk usage", { sentAt: at(14, 5), receipts })]));
  const { state, lines } = start(t, said([]));
  const bare = lines();

  for (const status of ["answered", "silent"] as const) {
    state.show(said([aReceipt("scout", status)]));
    assert.deepEqual(lines(), bare, status);
  }
  state.show(said([aReceipt("scout", "failed", "it was rude")]));
  assert.ok(lines().join("\n").includes("it was rude"), "while one that failed says why");
});

test("a thread or an agent's view of it that starts after its first item says how to read the rest", (t) => {
  const thread = aThread("th_1", { preview: "x" });
  const dm = { kind: "agent" as const, id: scout.id };
  const { state, drawn, screen } = start(t, onThread("scout", thread, aThreadView(thread, [aMessage("msg_1", zach, "x")], 37)));
  // One level is on show, so the lines of the thread are all there is, and a sentence wrapped over two is read as one.
  const said = (): string => drawn().replace(/\s+/g, " ");
  const shown = screen();
  assert.ok(shown?.kind === "thread" && shown.lead !== undefined && said().includes(shown.lead), drawn());

  const viewing = (before: number | null): Model =>
    onThread("scout", thread, aThreadView(thread, []), {
      open: { list: dm, item: { kind: "thread", place: dm, thread: thread.id, side: scout.id } },
      behind: { [scout.id]: sessionView({ items: [userItem("the newest", before === null ? 1 : 140)], before }) },
    });
  const trimmed = viewing(139);
  state.show(trimmed);
  const earlier = sessionLevel(trimmed, { now, self: SELF })?.lead;
  assert.ok(earlier !== undefined && said().includes(earlier), drawn());
  const full = viewing(null);
  state.show(full);
  assert.equal(sessionLevel(full, { now, self: SELF })?.lead, undefined, "one that starts at the session's start has nothing more to read");
  assert.ok(!said().includes(earlier), drawn());
});

test("an image a session was shown, or a tool gave back, is named by its media type", (t) => {
  const view = sessionView({
    items: [
      userItem("what is in this picture?", 1, [{ mimeType: "image/png", entry: 1, index: 0, omitted: false }]),
      toolItem("read", { status: "done", output: "shot.jpg", images: [{ mimeType: "image/jpeg", entry: 3, index: 0, omitted: false }], entry: 2 }),
    ],
  });
  const dm = { kind: "agent" as const, id: scout.id };
  const model = onThread("scout", open, undefined, {
    open: { list: dm, item: { kind: "thread", place: dm, thread: open.id, side: scout.id } },
    behind: { [scout.id]: view },
  });
  const { drawn } = start(t, model, { columns: 100 });

  assert.ok(drawn().includes("image/png") && drawn().includes("image/jpeg"), drawn());
});

function dragged(t: TestContext, name: string, text: string): string {
  const folder = mkdtempSync(join(tmpdir(), "shrimpy-console-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, name);
  writeFileSync(path, text);
  return `\u001b[200~${path.replaceAll(" ", "\\ ")}\u001b[201~`;
}

test("a dragged file is one piece of what is typed, which the arrows step over, and sent it goes with the message and leaves the words", async (t) => {
  const { terminal, state, lines } = start(t, conversation());
  terminal.type("ab");
  terminal.type(dragged(t, "tide notes.txt", "the tide is out"));
  assert.ok(lines().some((line) => line.includes("▤ tide notes.txt")), lines().join("\n"));

  terminal.type(LEFT);
  terminal.type(LEFT);
  terminal.type(BACKSPACE);
  terminal.type("c");
  terminal.type(ENTER);
  await until(() => state.calls.includes("write abc [tide notes.txt]"), "the message with its file");
  assert.ok(!lines().some((line) => line.includes("tide notes.txt")), "the input is empty again");
});

test("Right steps over a piece too, Backspace takes it out, and its file doesn't go", async (t) => {
  const { terminal, state, lines } = start(t, conversation());
  terminal.type(dragged(t, "notes.txt", "the tide is out"));
  terminal.type(LEFT);
  terminal.type(LEFT);
  terminal.type(RIGHT);
  terminal.type(BACKSPACE);
  assert.ok(!lines().some((line) => line.includes("notes.txt")), lines().join("\n"));
  terminal.type("hi");
  terminal.type(ENTER);
  await until(() => state.calls.includes("write hi"), "the message alone");
});

test("a message's pictures and then its files are lines with their names and sizes where the terminal draws no pictures, and a click opens one", (t) => {
  const board = { id: "att_1", name: "board.png", mediaType: "image/png", size: 182_000, width: 400, height: 300 };
  const sheet = { id: "att_2", name: "datasheet.pdf", mediaType: "application/pdf", size: 1_200_000, width: null, height: null };
  const model = onThread(
    "scout",
    open,
    aThreadView(open, [aMessage("msg_1", zach, "this one", { sentAt: at(14, 5), attachments: [sheet, board] })]),
  );
  const { terminal, state, lines } = start(t, model, { columns: 100 });
  setCapabilityOverrides({ hyperlinks: false, images: null });

  const pictureRow = lines().findIndex((line) => new RegExp(`▣ board\\.png\\s+${sizeWords(board.size)}`).test(line));
  const fileRow = lines().findIndex((line) => new RegExp(`▤ datasheet\\.pdf\\s+${sizeWords(sheet.size)}`).test(line));
  assert.ok(pictureRow !== -1 && fileRow === pictureRow + 1, lines().join("\n"));
  assert.ok(lines().findIndex((line) => line.includes("this one")) < pictureRow, "the words come first");

  for (const each of click(lines()[fileRow]!.indexOf("datasheet"), fileRow)) terminal.type(each);
  assert.equal(state.calls.at(-1), "fetch datasheet.pdf");
});

test("in Watch view, files attached to the agent's reply appear under its words and a click fetches them", (t) => {
  const chart = { id: "att_10", name: "life.png", mediaType: "image/png", size: 38_000, width: 400, height: 240 };
  const sheet = { id: "att_11", name: "datasheet.pdf", mediaType: "application/pdf", size: 1_200_000, width: null, height: null };
  const place = { kind: "agent" as const, id: scout.id };
  const model = onThread(
    "scout",
    open,
    aThreadView(open, [
      aMessage("msg_1", zach, "how long on two AA cells?", { sentAt: at(15, 40) }),
      aMessage("msg_2", scout, "About fourteen months.", { sentAt: at(15, 41), attachments: [chart, sheet] }),
    ]),
    {
      open: { list: place, item: { kind: "thread", place, thread: open.id, side: scout.id } },
      behind: {
        [scout.id]: sessionView({
          items: [
            { type: "user", entry: 1, at: at(15, 40), text: "how long on two AA cells?", images: [] },
            { type: "assistant", entry: 2, at: at(15, 41), text: "", thinking: "", streaming: false, ended: { how: "called_tools", detail: null } },
            {
              type: "tool",
              entry: 2,
              at: at(15, 41),
              id: "c1",
              name: "attach",
              args: JSON.stringify({ paths: ["life.png", "datasheet.pdf"] }),
              status: "done",
              output: "Attached life.png and datasheet.pdf to your reply.",
              images: [],
              notes: [],
            },
            { type: "assistant", entry: 4, at: at(15, 41), text: "About fourteen months.", thinking: "", streaming: false, ended: { how: "finished", detail: null } },
          ],
        }),
      },
    },
  );
  const { terminal, state, lines } = start(t, model, { columns: 100 });
  setCapabilityOverrides({ hyperlinks: false, images: null });

  const replyRow = lines().findIndex((line) => line.includes("About fourteen months."));
  const pictureRow = lines().findIndex((line) => new RegExp(`▣ life\\.png\\s+${sizeWords(chart.size)}`).test(line));
  const fileRow = lines().findIndex((line) => new RegExp(`▤ datasheet\\.pdf\\s+${sizeWords(sheet.size)}`).test(line));
  assert.ok(replyRow !== -1 && pictureRow > replyRow && fileRow === pictureRow + 1, lines().join("\n"));

  for (const each of click(lines()[fileRow]!.indexOf("datasheet"), fileRow)) terminal.type(each);
  assert.equal(state.calls.at(-1), "fetch datasheet.pdf");
});

test("an agent's files tab is its home: a folder opens beside the tree, a file where a thread would be, and Left goes back to the tab", (t) => {
  const top = { value: homeEntries("SOUL.md", "agent.json", "inbox/", "vault", "state", "triggers") };
  const home = (parts: Partial<Model["home"]> = {}): Model => scoutsList({ home: { ...NOTHING_READ, folders: { "": top }, ...parts } });
  const { terminal, state, drawn, screen } = start(t, home());
  terminal.type(TAB);
  terminal.type(TAB);
  assert.equal(screen()?.kind, "files");
  assert.ok(state.calls.includes("folder ") && state.calls.includes("index"), "the tab reads the home's top and every file in it");
  assert.ok(
    drawn().includes("SOUL.md") &&
      drawn().includes("vault/") &&
      !drawn().includes("agent.json") &&
      !drawn().includes("state/"),
    "the home as the tab lists it",
  );

  terminal.type(DOWN);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "files", "a folder opens beside the tree, with the keys still in it");
  assert.ok(state.calls.includes("folder vault"), "and is read, and the empty one above it is passed over");
  state.show(home({ folders: { "": top, vault: { value: homeEntries("backups.md") } } }));
  assert.ok(drawn().includes("backups.md"), drawn());
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "doc", "→ again goes into the folder");
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "files", "and ← comes back to the tab");

  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.ok(
    state.calls.includes("file vault/backups.md") &&
      state.calls.includes("links vault/backups.md"),
    "a file opens where a thread would be, with what links to it",
  );
  state.show(home({ folders: { "": top, vault: { value: homeEntries("backups.md") } }, files: { "vault/backups.md": { value: { kind: "text", text: "Snapshots nightly." } } } }));
  assert.equal(screen()?.kind, "doc");
  assert.ok(drawn().includes("Snapshots nightly."));

  terminal.type(LEFT);
  assert.equal(screen()?.kind, "files", "left goes back to the tab");
  terminal.type("snap");
  assert.equal(state.calls.at(-1), "find snap", "and what is typed there finds in the whole home");
  terminal.type(ESC);
  assert.equal(state.calls.at(-1), "find ", "Esc empties the field");
  for (let at = 0; at < 5; at += 1) terminal.type(UP);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "page", "the agent's name opens its page");
  assert.ok(asked(state).includes("close"), "with nothing open in the list");
});

const paste = (text: string): string => `\u001b[200~${text}\u001b[201~`;

function searchable(state: FakeState, hits: SearchHit[] = []): void {
  Object.assign(state, {
    search(query: string) {
      state.calls.push(`search ${query}`);
      state.show({ ...state.model(), search: { query, hits, problem: undefined } });
    },
    closeSearch() {
      state.calls.push("close search");
      state.show({ ...state.model(), search: undefined });
    },
  });
}

const rowAt = (lines: string[], text: string): number => lines.findIndex((line) => line.includes(text));
const railRowAt = (lines: string[], text: string): number => lines.findIndex((line) => line.slice(0, 26).trim() === text);

test("what is typed or pasted in the search or an agent's files can't reach the terminal", (t) => {
  const hostile = `\u001b]52;c;cHduZWQ=\u0007\u009b6n\u001b[2J‮`;
  const { terminal, state, drawing, screen } = start(t, scoutsList());
  searchable(state);
  const drawn: string[] = [];
  terminal.type(TAB);
  terminal.type(TAB);
  assert.equal(screen()?.kind, "files");
  terminal.type(paste(`back${hostile}\nup`));
  terminal.type("\u0085x");
  drawn.push(...drawing.render());
  assert.equal(state.calls.at(-1), "find back upx", "in an agent's files");

  terminal.type(ESC);
  terminal.type(ESC);
  for (let at = 0; at < 12; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "search");
  terminal.type(paste(`back${hostile}\nup`));
  terminal.type("\u0085x");
  drawn.push(...drawing.render());
  assert.equal(state.model().search?.query, "back upx", "and in the search");

  const own = new RegExp("\\u001b\\[[0-9;:]*m|\\u001b_pi:[^\\u0007]*\\u0007|\\u001b\\]8;;\\u0007", "g");
  assert.doesNotMatch(drawn.join("\n").replace(own, ""), new RegExp("[\\u0000-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u202a-\\u202e]"));
  for (const sequence of ["\u001b]52;c;cHduZWQ", "\u009b6n"]) assert.ok(!terminal.output().includes(sequence), `${JSON.stringify(sequence)} reached the terminal`);
});

test("← and → cross what is typed a character at a time, and the search and an agent's files each keep their own caret", (t) => {
  const { terminal, state, screen, lines } = start(t, scoutsList(), { columns: 140, rows: 30 });
  searchable(state);
  terminal.type(TAB);
  terminal.type(TAB);
  terminal.type("日本🦐");
  for (let at = 0; at < 3; at += 1) terminal.type(LEFT);
  assert.equal(screen()?.kind, "files", "each ← crosses one character, whatever its size");
  terminal.type("x");
  assert.equal(state.calls.at(-1), "find x日本🦐");

  for (const each of click(4, railRowAt(lines(), "search"))) terminal.type(each);
  assert.equal(screen()?.kind, "search");
  terminal.type("hello world");
  for (const each of click(4, railRowAt(lines(), "scout"))) terminal.type(each);
  assert.equal(screen()?.kind, "files", "scout's list is open on its files again");
  terminal.type(LEFT);
  terminal.type("y");
  assert.equal(state.calls.at(-1), "find yx日本🦐", "where its caret was left, which the search's doesn't move");
  terminal.type(LEFT);
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "agents", "and ← from the start of what is typed goes back");
});

test("Tab or a click on its label shuts a section of the first screen, and either opens it again", (t) => {
  const { terminal, lines } = start(t, aModel({ listing: aListing([anAgent("mechanic"), anAgent("scout"), aChatServer()]) }));
  const label = (): number => lines().findIndex((line) => /^ agents ┈/.test(line));
  const shut = (): number => lines().findIndex((line) => line.includes("agents · 2"));
  assert.ok(label() > 0 && shut() === -1);

  for (const each of click(3, label())) terminal.type(each);
  assert.ok(shut() > 0 && !lines().some((line) => line.trim().startsWith("scout")), lines().join("\n"));
  // On the rule after the label, since a second click on the same word this soon selects the word.
  for (const each of click(30, shut())) terminal.type(each);
  assert.ok(label() > 0 && lines().some((line) => line.trim().startsWith("scout")));

  terminal.type(TAB);
  assert.ok(shut() > 0, "Tab shuts the section the keys are in");
  terminal.type(RIGHT);
  assert.ok(label() > 0, "and → on its label opens it");
});

test("recent lists the newest threads under the agents, and → opens one in its agent's list", (t) => {
  const { terminal, state, lines } = start(t, aModel({ listing: aListing([anAgent("scout"), aChatServer()]), ...scoutSays(), dms: { [scout.id]: aDm("scout", [second, open]) } }));
  const recent = rowAt(lines(), "recent");
  assert.ok(recent > 0 && rowAt(lines(), "Rotate the logs") > recent && rowAt(lines(), "Check the disk usage") > rowAt(lines(), "Rotate the logs"), lines().join("\n"));
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), `open from ${scout.id} ${second.id}`);
});

test("the line under the agents the person last wrote to opens every agent in place, and going back finds the keys on the row that opened one", (t) => {
  const crew = Array.from({ length: 14 }, (_, index) => `crew-${String(index + 1).padStart(2, "0")}`);
  const model = (opened?: string, written = ["crew-03", "crew-07"]): Model =>
    aModel({
      listing: aListing([...crew.map((name) => anAgent(name)), aChatServer()]),
      dms: Object.fromEntries(written.map((name, index) => [agentMember(name).id, aDm(name, [], index + 1)])),
      open: { list: opened === undefined ? undefined : { kind: "agent", id: agentMember(opened).id }, item: undefined },
    });
  const { terminal, state, lines } = start(t, model(), { rows: 40 });
  const rowOf = (line: string): string | undefined => /^.{1,2}(crew-\d+|all)\b/.exec(line)?.[1];
  const rows = (): string[] => lines().flatMap((line) => rowOf(line) ?? []);
  const selected = (name: string): string => `select ${agentMember(name).id}`;
  assert.deepEqual(rows(), ["crew-03", "crew-07", "all"]);

  for (const each of click(4, lines().findIndex((line) => rowOf(line) === "all"))) terminal.type(each);
  assert.deepEqual(rows(), ["crew-03", "crew-07", "all", ...crew], "a click opens it");
  for (let at = 0; at < 7; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), selected("crew-07"));
  state.show(model("crew-07"));
  terminal.type(LEFT);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), selected("crew-08"), "the keys were on crew-07 among all of them, not on its listed row");

  state.show(model("crew-08"));
  terminal.type(LEFT);
  terminal.type(TAB);
  assert.deepEqual(rows(), ["crew-03", "crew-07", "all"], "Tab shuts it");
  terminal.type(UP);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), selected("crew-07"), "with the keys on the line itself");

  // An agent that isn't listed is opened from the search, and a message to it lists it.
  state.show(model("crew-11"));
  state.show(model("crew-11", ["crew-03", "crew-07", "crew-11"]));
  terminal.type(LEFT);
  terminal.type(UP);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), selected("crew-07"), "the keys were on crew-11's own row, under crew-07's");
});

test("each group opens in place under the listed agents, Tab on an agent in it shuts it again, and an open agent has the keys on the line of its group while that is shut", (t) => {
  const crew = Array.from({ length: 14 }, (_, index) => `crew-${String(index + 1).padStart(2, "0")}`);
  const groups = { "home lab": ["crew-03", "crew-05", "crew-08"], "everything that watches the house": ["crew-11"] };
  const model = (opened?: string): Model =>
    aModel({
      listing: inGroups(aListing([...crew.map((name) => anAgent(name)), aChatServer()]), groups),
      dms: Object.fromEntries(["crew-03", "crew-07"].map((name, index) => [agentMember(name).id, aDm(name, [], index + 1)])),
      open: { list: opened === undefined ? undefined : { kind: "agent", id: agentMember(opened).id }, item: undefined },
    });
  const { terminal, state, lines } = start(t, model(), { columns: 140, rows: 60 });
  const rows = (): string[] => lines().flatMap((line) => /^.{1,2}(crew-\d+|home lab|everything|other)\b/.exec(line)?.[1] ?? []);
  const selected = (name: string): string => `select ${agentMember(name).id}`;
  assert.deepEqual(rows(), ["crew-03", "crew-07", "everything", "home lab", "other"]);
  assert.ok(lines().some((line) => /^ everything.*… · 1 /.test(line)), "a long name is cut before how many agents the group has");

  for (const each of click(4, lines().findIndex((line) => /^ other/.test(line)))) terminal.type(each);
  terminal.type(UP);
  terminal.type(RIGHT);
  const others = crew.filter((name) => !Object.values(groups).flat().includes(name));
  assert.deepEqual(rows(), ["crew-03", "crew-07", "everything", "home lab", "crew-03", "crew-05", "crew-08", "other", ...others]);
  terminal.type(DOWN);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), selected("crew-05"));

  state.show(model("crew-05"));
  terminal.type(LEFT);
  terminal.type(TAB);
  assert.deepEqual(rows(), ["crew-03", "crew-07", "everything", "home lab", "other", ...others], "Tab shuts the group the keys are in, and no other");

  // An agent that isn't listed is opened from the search.
  state.show(model("crew-11"));
  terminal.type(LEFT);
  terminal.type(RIGHT);
  assert.deepEqual(rows().slice(2, 5), ["everything", "crew-11", "home lab"]);
});

test("a message opened from the search has the keys again on the way back, and typing or another /search puts them on the first result, an agent", async (t) => {
  const hits = ["msg_3", "msg_2"].map((id) => ({ message: aMessage(id, scout, "The disk is full.", { threadId: open.id, sentAt: at(14, 6) }), threadName: null }));
  const listing = aListing([anAgent("diskette"), anAgent("scout"), aChatServer()]);
  const { terminal, state, screen, lines } = start(t, aModel({ listing }), { columns: 140, rows: 30 });
  searchable(state, hits);
  for (const each of click(4, rowAt(lines(), "search"))) terminal.type(each);
  terminal.type("disk");
  terminal.type(DOWN);
  terminal.type(DOWN);
  terminal.type(ENTER);
  assert.equal(state.calls.at(-1), "open hit msg_2", "under the agent and the newer message");

  const there = conversation();
  const item = there.open.item === undefined ? undefined : { ...there.open.item, at: { message: "msg_2", seq: 2 } };
  state.show({ ...there, listing, search: state.model().search, open: { ...there.open, item } });
  assert.equal(screen()?.kind, "thread");
  terminal.type(ESC);
  assert.equal(screen()?.kind, "search");
  terminal.type(ENTER);
  assert.equal(state.calls.at(-1), "open hit msg_2", "not the first result");
  for (const each of click(4, railRowAt(lines(), SEARCH_DETAIL))) terminal.type(each);
  assert.equal(screen()?.kind, "search");
  terminal.type(ENTER);
  assert.equal(state.calls.at(-1), "open hit msg_2", "nor when a click goes back to the search");
  terminal.type(ESC);
  for (const each of click(30, rowAt(lines(), "The disk is full."))) terminal.type(each);
  terminal.type(ESC);
  terminal.type(ENTER);
  assert.equal(state.calls.at(-1), "open hit msg_3", "and the one a click opened");

  terminal.type(ESC);
  terminal.type("e");
  terminal.type(DOWN);
  terminal.type(ENTER);
  assert.equal(state.calls.at(-1), "open hit msg_3", "one down from the agent");
  terminal.type("/search disk");
  terminal.type(ENTER);
  await until(() => screen()?.kind === "search", "another search");
  terminal.type(ENTER);
  assert.equal(state.calls.at(-1), `select ${agentMember("diskette").id}`);
});

test("a hit opens its thread at the message it found, and one opened around an old message offers its newest", (t) => {
  const hit = { message: aMessage("msg_2", scout, "Disk is **43%** used.", { threadId: open.id, sentAt: at(14, 6) }), threadName: null };
  const { terminal, state, screen, lines } = start(t, aModel({ listing: aListing([anAgent("scout"), aChatServer()]), ...scoutSays(), dms: { [scout.id]: aDm("scout", [open]) } }));
  searchable(state, [hit]);
  for (let at = 0; at < 12; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  terminal.type("disk");
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), "open hit msg_2");

  const around = conversation();
  const view = around.thread;
  assert.ok(view !== undefined);
  const item = around.open.item === undefined ? undefined : { ...around.open.item, at: { message: "msg_2", seq: 2 } };
  state.show({ ...around, open: { ...around.open, item }, search: state.model().search, thread: { ...view, around: true } });
  assert.equal(screen()?.kind, "thread");
  const latest = rowAt(lines(), LATEST_MESSAGES);
  assert.ok(latest > 0, lines().join("\n"));
  assert.ok(lines().at(-1)?.includes("ctrl+l"), "the keys line names the key");
  terminal.type(CTRL_L);
  assert.equal(state.calls.at(-1), `open ${open.id}`, "which opens the thread at its newest");
  state.calls.length = 0;
  for (const each of click(lines()[latest]?.indexOf(LATEST_MESSAGES) ?? 0, latest)) terminal.type(each);
  assert.equal(state.calls.at(-1), `open ${open.id}`, "and so does a click");
});

test("in an agent's files a shut folder opens again, and a folder's page changes its order", (t) => {
  const folders = { "": { value: homeEntries("vault") }, vault: { value: homeEntries("a.md", "b.md") } };
  const index = { value: { files: [{ path: "vault/a.md", size: 40, changed: at(9, 0) }, { path: "vault/b.md", size: 40, changed: at(14, 0) }], cut: false } };
  const home = (): Model => scoutsList({ home: { ...NOTHING_READ, folders, index } });
  const { terminal, state, screen, lines } = start(t, home(), { columns: 100, rows: 30 });
  searchable(state);
  terminal.type(TAB);
  terminal.type(TAB);
  for (let at = 0; at < 3; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.ok(rowAt(lines(), "▾ vault/") > 0, "→ opens a folder in the tree");
  terminal.type(LEFT);
  assert.ok(rowAt(lines(), "▸ vault/") > 0, "← shuts it");
  terminal.type(RIGHT);
  assert.ok(rowAt(lines(), "▾ vault/") > 0 && screen()?.kind === "files", "and → opens it in the tree again, with the keys left there");

  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "doc", "→ on the open folder goes into its page");
  const order = (): number => rowAt(lines(), "a.md") - rowAt(lines(), "b.md");
  assert.ok(order() < 0, "by name");
  terminal.type(UP);
  terminal.type(RIGHT);
  assert.ok(order() > 0, "→ on the order puts what changed last first");
  terminal.type(RIGHT);
  assert.ok(order() < 0, "and back by name");

});

test("Ctrl+N from a file or folder of an agent's files starts a thread with its path typed and from the agent's other tabs an empty one, and closes the search but for while the search is in front", (t) => {
  const home = (): Model => scoutsList({ home: { ...NOTHING_READ, folders: { "": { value: homeEntries("vault") }, vault: { value: homeEntries("a.md") } } } });
  const dm: Place = { kind: "agent", id: scout.id };
  const started = (): Model => ({ ...home(), open: { list: dm, item: { kind: "thread", place: dm, thread: undefined, side: undefined, start: 1 } } });
  const typed = (lines: string[]): boolean => lines.some((line) => line.split("│").at(-1)?.includes("vault/") === true);
  const { terminal, state, screen, lines } = start(t, home(), { columns: 100, rows: 30 });
  searchable(state);
  terminal.type(TAB);
  terminal.type(TAB);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.ok(typed(lines()), "the folder is open beside the tree");
  terminal.type(TAB);
  terminal.type(CTRL_N);
  assert.equal(state.calls.at(-1), "start");
  state.show(started());
  assert.ok(!typed(lines()), "from chat the thread starts empty");

  state.show(home());
  terminal.type(LEFT);
  terminal.type(TAB);
  terminal.type(TAB);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "doc");
  terminal.type(CTRL_N);
  state.show(started());
  assert.ok(typed(lines()), "from the folder it starts with its path typed");

  state.show(home());
  terminal.type(LEFT);
  terminal.type(LEFT);
  for (let at = 0; at < 12; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "search");
  state.calls.length = 0;
  terminal.type(CTRL_N);
  assert.equal(state.calls.length, 0, "while the search is in front Ctrl+N does nothing");
  state.show({ ...started(), open: { list: dm, item: { kind: "thread", place: dm, thread: open.id, side: undefined } }, search: state.model().search });
  assert.equal(screen()?.kind, "thread");
  terminal.type(CTRL_N);
  assert.ok(state.calls.includes("close search") && state.calls.at(-1) === "start" && state.model().search === undefined, "and a thread it starts closes the search");
});

test("a line found in an agent's files opens its file at that line with what was found marked, in a text file and in a note's source", async (t) => {
  const text = Array.from({ length: 120 }, (_, at) => (at === 99 ? "line 100 holds the snapshot" : at === 4 ? "line 5 holds a snapshot too" : `line ${String(at + 1)}`)).join("\n");
  const note = `# Notes\n\n${text}`;
  const found = { lines: [{ path: "log.txt", line: 100, text: "line 100 holds the snapshot" }, { path: "note.md", line: 102, text: "line 100 holds the snapshot" }], cut: false };
  const files = { "log.txt": { value: { kind: "text" as const, text } }, "note.md": { value: { kind: "text" as const, text: note } } };
  const model = (query: string): Model => scoutsList({ home: { ...NOTHING_READ, folders: { "": { value: [] } }, files, found: { query, read: { value: found } } } });
  const { terminal, state, lines, screen, drawing } = start(t, model(""), { columns: 100, rows: 24 });
  Object.assign(state, { findInHome: (query: string) => state.show(model(query)) });
  const marked = (): boolean => drawing.render().some((line) => line.includes("\u001b[4msnapshot"));
  terminal.type(TAB);
  terminal.type(TAB);
  terminal.type("snapshot");
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "doc");
  await until(() => rowAt(lines(), "line 100 holds the snapshot") > 0, "the text file at the line that was found");
  assert.equal(rowAt(lines(), "line 5 holds"), -1, "not at its first match");
  assert.ok(marked());

  terminal.type(LEFT);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  terminal.type(TAB);
  await until(() => rowAt(lines(), "line 100 holds the snapshot") > 0 && rowAt(lines(), "# Notes") === -1, "the note's source at the line that was found");
  assert.ok(marked());
});

test("nothing a terminal would act on comes out of a note's entities or encoded links, or an SVG's source", (t) => {
  const encoded = "&#x1b;]52;c;cHduZWQ=&#7; &#x9b;6n &#x202e;&#27;[2J";
  const note = [`# Head ${encoded}`, "", `Words ${encoded}`, "", `[a link](a%1b%5d0%3bpwned%07.md) ![a picture ${encoded}](b%1b[2J.png)`, "", `<details open><summary>fold ${encoded}</summary>`, "", "inside", "", "</details>"].join("\n");
  const svg = `<svg>\u001b]52;c;cHduZWQ=\u0007\u009b6n<text>\u001b[2J\u202e</text></svg>`;
  const files = { "note.md": { value: { kind: "text" as const, text: note } }, "draw.svg": { value: { kind: "text" as const, text: svg } } };
  const { terminal, drawing, screen } = start(t, scoutsList({ home: { ...NOTHING_READ, folders: { "": { value: homeEntries("draw.svg", "note.md") } }, files } }), { columns: 150, rows: 40 });
  const drawn: string[] = [];
  terminal.type(TAB);
  terminal.type(TAB);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "doc");
  terminal.type(TAB);
  drawn.push(...drawing.render());
  terminal.type(LEFT);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  drawn.push(...drawing.render());
  terminal.type(TAB);
  drawn.push(...drawing.render());

  const own = new RegExp("\\u001b\\[[0-9;:]*m|\\u001b_pi:[^\\u0007]*\\u0007|\\u001b\\]8;;\\u0007", "g");
  const text = drawn.join("\n").replace(own, "");
  assert.doesNotMatch(text, new RegExp("[\\u0000-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u202a-\\u202e]"));
  for (const wanted of ["Head", "Words", "a link", "fold", "inside", "<svg>"]) assert.ok(text.includes(wanted), wanted);
  for (const sequence of ["\u001b]52;c;cHduZWQ", "\u009b6n", "\u001b]0;pwned"]) assert.ok(!terminal.output().includes(sequence), `${JSON.stringify(sequence)} reached the terminal`);
});

test("a note's folds start as it writes them, its writer's marks are not what a search found, a linked picture opens its link, and a heading link scrolls the note", async (t) => {
  const filler = Array.from({ length: 60 }, (_, at) => `filler ${String(at + 1)}`).join("\n\n");
  const note = [
    "# Top",
    "",
    "<mark>tide</mark> was marked by its writer, and [the end](#the-end) is below.",
    "",
    "<details open><summary>open fold</summary>",
    "",
    "inside the open fold",
    "",
    "</details>",
    "",
    "[![tide](tide.png)](other.md)",
    "",
    filler,
    "",
    "## The end",
    "",
    "the tide again",
  ].join("\n");
  const index = { value: { files: ["note.md", "other.md", "tide.png"].map((path) => ({ path, size: 9, changed: at(9, 0) })), cut: false } };
  const files = { "note.md": { value: { kind: "text" as const, text: note } } };
  const thumbnails = { "tide.png": { problem: { said: "Not made." } } };
  const { terminal, state, drawing, lines, screen } = start(t, scoutsList({ home: { ...NOTHING_READ, folders: { "": { value: homeEntries("note.md") } }, files, index, thumbnails } }), { columns: 100, rows: 30 });
  terminal.type(TAB);
  terminal.type(TAB);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "doc");
  assert.ok(rowAt(lines(), "inside the open fold") > 0, "a fold written open starts open");
  assert.ok(rowAt(lines(), "Top") > 0, "and the note opens at its top, whatever its writer marked");
  assert.ok(!drawing.render().some((line) => line.includes("was marked") && line.includes("\u001b[4mtide")), "which isn't drawn as what a search found");

  terminal.type(ENTER);
  await until(() => rowAt(lines(), "The end") > 0 && rowAt(lines(), "Top") === -1, "the heading the link names");
  assert.equal(screen()?.kind, "doc");

  for (let at = 0; at < 2; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.ok(state.calls.includes("file other.md"), "→ on the picture opens what it links to");
});

test("→ on context/ opens the files the agent reads there as one page, a link to one of them goes to it on the page, and ← goes back to the link", async (t) => {
  const filler = Array.from({ length: 60 }, (_, at) => `filler ${String(at + 1)}`).join("\n\n");
  const text = (written: string): Model["home"]["files"][string] => ({ value: { kind: "text", text: written } });
  const home: Model["home"] = {
    ...NOTHING_READ,
    folders: { "": { value: homeEntries("context") } },
    context: { value: { files: ["context/boats.md", "context/tides.md"], skipped: [{ path: "context/map.txt", kind: "file", reason: "not Markdown" }] } },
    files: { "context/boats.md": text(`# Boats\n\nThey wait for [the tides](tides.md).\n\n${filler}`), "context/tides.md": text(`# Tides\n\n${filler}`) },
  };
  const { terminal, state, lines, screen } = start(t, scoutsList({ home }), { columns: 100, rows: 30 });
  terminal.type(TAB);
  terminal.type(TAB);
  for (let at = 0; at < 3; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "doc");
  for (const path of ["context/boats.md", "context/tides.md"]) assert.ok(state.calls.includes(`file ${path}`) && state.calls.includes(`links ${path}`), path);
  assert.ok(rowAt(lines(), "context/boats.md") > 0 && rowAt(lines(), "Boats") > 0);

  terminal.type(RIGHT);
  const atTides = (heading: string) => (): boolean => rowAt(lines(), "context/tides.md") > 0 && rowAt(lines(), heading) > 0 && rowAt(lines(), "Boats") === -1;
  await until(atTides("Tides"), "the page at the file the link names");
  terminal.type(TAB);
  await until(atTides("# Tides"), "the source of the same file");
  terminal.type(TAB);
  await until(() => atTides("Tides")() && rowAt(lines(), "# Tides") === -1, "and the file as it reads again");
  terminal.type(LEFT);
  await until(() => rowAt(lines(), "They wait for the tides") > 0, "the link that was followed");
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "files");
});

test("the page of context/ stays at the file it was opened at while what links to the files above comes in, and goes back to it once the agent is reached again", async (t) => {
  const filler = Array.from({ length: 60 }, (_, at) => `filler ${String(at + 1)}`).join("\n\n");
  const text = (written: string): Model["home"]["files"][string] => ({ value: { kind: "text", text: written } });
  const notes = ["vault/moon.md", ...Array.from({ length: 12 }, (_, at) => `vault/trip-${String(at + 1)}.md`)];
  const linking = (paths: string[], to: string): Model["home"]["links"][string] => ({ value: { lines: paths.map((path) => ({ path, line: 1, text: `See [it](../context/${to}).` })), cut: false } });
  const read = ["context/boats.md", "context/tides.md", "context/winds.md"];
  const home: Model["home"] = {
    ...NOTHING_READ,
    folders: { "": { value: homeEntries("context") } },
    context: { value: { files: read, skipped: [] } },
    index: { value: { files: [...read, ...notes].map((path) => ({ path, size: 40, changed: at(9, 0) })), cut: false } },
    files: { "context/boats.md": text(`They wait for [the tides](tides.md).\n\n${filler}`), "context/tides.md": text("High at noon."), "context/winds.md": text(filler) },
  };
  const { terminal, state, lines } = start(t, scoutsList({ home }), { columns: 100, rows: 30 });
  terminal.type(TAB);
  terminal.type(TAB);
  for (let at = 0; at < 3; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  terminal.type(RIGHT);
  await until(() => rowAt(lines(), "High at noon.") > 0, "the file the link names");
  const row = rowAt(lines(), "High at noon.");

  const linked = { ...home, links: { "context/boats.md": linking(notes.slice(1), "boats.md"), "context/tides.md": linking(["vault/moon.md"], "tides.md") } };
  state.show(scoutsList({ home: linked }));
  await until(() => rowAt(lines(), "High at noon.") === row && rowAt(lines(), "vault/moon.md") > row, "the same file, with the note that links to it");

  const failed = { problem: { said: "not reached" } };
  const gone = Object.fromEntries(read.map((path) => [path, failed]));
  state.show(scoutsList({ ...scoutSays({ link: { state: "down", why: { kind: "lost" } } }), home: { ...linked, context: failed, files: gone } }));
  await until(() => rowAt(lines(), "High at noon.") === -1, "the agent gone");
  state.show(scoutsList({ home: { ...linked, files: gone } }));
  state.show(scoutsList({ home: linked }));
  await until(() => rowAt(lines(), "High at noon.") === row, "the file again, where it was");
});

test("what couldn't be read of an agent's home, or found in it, is asked for again once the agent is reached", (t) => {
  const down = scoutsList({ ...scoutSays({ link: { state: "down", why: { kind: "lost" } } }) });
  const failed = { problem: { said: "not reached" } };
  const { terminal, state } = start(t, down);
  terminal.type(TAB);
  terminal.type(TAB);
  terminal.type("snap");
  const reads = (): number => state.calls.filter((call) => call === "index").length;
  const finds = (): number => state.calls.filter((call) => call === "find snap").length;
  assert.equal(reads(), 1);
  assert.equal(finds(), 1);
  state.show({ ...down, home: { ...NOTHING_READ, index: failed, found: { query: "snap", read: failed } } });
  assert.equal(reads(), 1, "a read that failed is not asked for again while nothing changed");
  assert.equal(finds(), 1);
  state.show({ ...scoutsList(), home: { ...NOTHING_READ, index: failed, found: { query: "snap", read: failed } } });
  assert.equal(reads(), 2);
  assert.equal(finds(), 2);
});

test("what doesn't fit in an agent's files or a file's page wraps or is cut with a mark, and none of it is lost at the pane's edge", (t) => {
  const long = "averyveryveryverylongwordwithoutanyspaces".repeat(3);
  const note = [
    "---",
    `title: ${long} ENDTITLE`,
    "---",
    `# ${long} ENDHEAD`,
    "```",
    `code ${long} ENDCODE`,
    "```",
    `<details><summary>${"summary ".repeat(12)}ENDSUMMARY</summary>`,
    "",
    "inside",
    "",
    "</details>",
    "",
    `| ${long} ENDCELL | ${"b ".repeat(40)} |`,
    "|---|---|",
    `| 1 | 2 ${"日本語".repeat(20)} |`,
  ].join("\n");
  const model = scoutsList({
    home: {
      ...NOTHING_READ,
      folders: {
        "": { value: homeEntries("vault", "note.md") },
        vault: { value: [{ name: `${long}.md`, kind: "file", size: 123456, empty: false }] },
      },
      index: { value: { files: [{ path: "note.md", size: 900, changed: at(14, 0) }], cut: false } },
      files: { "note.md": { value: { kind: "text", text: note } } },
      links: { "note.md": { value: { lines: [{ path: `${long}/${long}.md`, line: 1, text: "[[note]]" }], cut: false } } },
    },
  });
  const { terminal, drawn, lines, screen } = start(t, model, { columns: 100, rows: 60 });
  terminal.type(TAB);
  terminal.type(TAB);
  terminal.type(`${"日本語".repeat(10)}終`);
  assert.ok(lines().some((line) => line.split("│")[0]?.includes("終") === true), "the field keeps the caret's end of what is typed on show");
  terminal.type(ESC);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.ok(drawn().includes(sizeWords(123456)), "a folder's row with a long name keeps its size");
  for (let at = 0; at < 2; at += 1) terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "doc");
  for (const end of ["ENDTITLE", "ENDHEAD", "ENDCODE", "ENDSUMMARY", "ENDCELL"]) assert.ok(drawn().includes(end), `${end}: ${drawn()}`);
  assert.ok(lines().some((line) => /averyvery\S*…$/.test(line)), "a note that links here, with a long path, is cut with a mark");
});

test("an agent's DM thread with another agent is in what its list observes", (t) => {
  const disk = aThread("th_a", { preview: "check the disk", updatedAt: at(14, 5) });
  const peer = aThread("th_b", { name: "ROM sync", updatedAt: at(14, 4) });
  const list = aModel({
    open: { list: { kind: "agent", id: scout.id }, item: undefined },
    listing: aListing([anAgent("scout"), anAgent("maya"), aChatServer()]),
    ...scoutSays(),
    dms: { [scout.id]: aDm("scout", [disk]) },
    readOnly: {
      ch_dm: {
        channel: { id: "ch_dm", kind: "dm", name: "", members: [scout, agentMember("maya")] },
        threads: [peer],
        unread: {},
        muted: [],
        wrote: undefined,
      },
    },
  });
  const { terminal, state, drawn } = start(t, list, { columns: 100 });
  assert.ok(drawn().includes("check the disk") && !drawn().includes("ROM sync"), "the person's thread with the agent");
  terminal.type(TAB);
  assert.ok(!drawn().includes("check the disk") && drawn().includes("ROM sync"), "and the agent-to-agent DM in what it observes");

  terminal.type(ENTER);
  assert.deepEqual(asked(state), ["open th_b"], "the thread was the one chosen");
});

test("/devices lists the person's devices, and /devices revoke ends a device's link", { timeout: 30_000 }, async (t) => {
  const gateway = await startTestGateway(t, { listen: [{ host: "127.0.0.1", port: 0 }] });
  const rig = await startRig(t);
  const [address] = gateway.listening.listen;
  assert.ok(address);
  // A machine of the person's joins with an invitation and the hello `shrimpy join` says, and links in with its token.
  const person = await gateway.connect();
  const roster = await person.host.get(Roster, {}, BACKGROUND_CONTEXT);
  stopAfter(t, () => roster.release());
  const invited = await roster.inviteDevice(BACKGROUND_CONTEXT);
  assert.ok(invited.kind === "done");
  const { code, fingerprint } = invited.value;
  const entry = { ...address, fingerprint };
  const token = newToken();
  const joined = await sayHello(entry, { kind: "join", name: null, token, code });
  joined.linked.drop();
  const device = await connectClient({ place: entry, token });
  stopAfter(t, () => device.close());
  const terminal = new FakeTerminal(100, 30);
  const drawing = startDrawing({ state: rig.state, terminal, now: () => now, quitWindowMs: 60_000 });
  stopAfter(t, () => drawing.stop());
  const drawn = (): string => visible(drawing.render()).join("\n");
  await rig.until((model) => model.open.list !== undefined, "the agent's list");
  rig.state.startThread();

  terminal.type("/devices");
  terminal.type(ENTER);
  await until(() => drawn().includes(hostname()), "the device to be listed by its label");
  terminal.type(`/devices revoke ${hostname()}`);
  terminal.type(ENTER);

  await within(10_000, device.closed, "the device's link to end");
  await until(() => roster.ways.value.every((way) => way.kind !== "device"), "the roster to have no device");
});

test("what is typed in a new thread while its first message is sent stays in the thread it makes, and the next new thread starts empty", { timeout: 30_000 }, async (t) => {
  const rig = await startRig(t);
  const terminal = new FakeTerminal(100, 30);
  const drawing = startDrawing({ state: rig.state, terminal, now: () => now, quitWindowMs: 60_000 });
  stopAfter(t, () => drawing.stop());
  const lines = (): string[] => visible(drawing.render());
  await rig.until((model) => model.open.list !== undefined, "the agent's list");
  rig.state.startThread();

  terminal.type("a fresh topic");
  terminal.type(ENTER);
  terminal.type("and one more thing");
  await rig.until((model) => model.open.item?.thread !== undefined, "the thread to come to be");
  assert.ok(shows(lines(), "and one more thing"), "what was typed is still in the input");

  rig.state.startThread();
  assert.ok(!lines().some((line) => line.includes("and one more thing")), "the next new thread's input is empty");
});

test("a message that fails after its new thread exists comes back to that thread's editor", { timeout: 30_000 }, async (t) => {
  const rig = await startRig(t, { sendMs: 300 });
  const terminal = new FakeTerminal(100, 30);
  const drawing = startDrawing({ state: rig.state, terminal, now: () => now, quitWindowMs: 60_000 });
  stopAfter(t, () => drawing.stop());
  const lines = (): string[] => visible(drawing.render());
  await rig.until((model) => model.open.list !== undefined && model.chat.state === "up", "the agent's list");
  rig.state.startThread();
  const stop = rig.state.subscribe((model) => {
    if (model.open.item?.thread === undefined) return;
    rig.chat.freeze();
    stop();
  });
  stopAfter(t, () => rig.chat.thaw());

  terminal.type("a fresh topic");
  terminal.type(ENTER);
  terminal.type("and one more thing");
  terminal.type(ENTER);

  await rig.until((model) => model.notice?.kind === "not-sent", "the second message to fail");
  assert.notEqual(rig.state.model().open.item?.thread, undefined, "the thread the first message made is open");
  await until(() => shows(lines(), "and one more thing"), "the message back in that thread's editor");
});

test("messages that are not sent come back to the editor in the order they were typed", { timeout: 30_000 }, async (t) => {
  const rig = await startRig(t, { sendMs: 300 });
  const thread = await rig.thread("scout", "go");
  const terminal = new FakeTerminal(100, 30);
  const drawing = startDrawing({ state: rig.state, terminal, now: () => now, quitWindowMs: 60_000 });
  stopAfter(t, () => drawing.stop());
  const lines = (): string[] => visible(drawing.render());
  await rig.until((model) => model.open.list !== undefined && model.chat.state === "up", "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => model.thread?.messages.length === 1, "the thread");
  rig.chat.freeze();
  stopAfter(t, () => rig.chat.thaw());

  terminal.type("the tide");
  terminal.type(ENTER);
  terminal.type("is out");
  terminal.type(ENTER);

  await until(() => shows(lines(), "the tide") && shows(lines(), "is out"), "both messages back in the editor");
  const row = (text: string): number => lines().findIndex((line) => line.split("│").at(-1)?.trim() === text);
  assert.ok(row("the tide") < row("is out"), lines().join("\n"));
});

test("a thread on show is marked read as messages come, and one that is not on show is not", { timeout: 30_000 }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");
  const asScout = await rig.asAgent("scout");
  const other = await rig.thread("scout", "something else");
  const first = await rig.thread("scout", "first");
  await asScout.post(first.id, "one");
  // Two levels side by side: the thread stays on show while the keys are in the list.
  const terminal = new FakeTerminal(100, 30);
  const drawing = startDrawing({ state: rig.state, terminal, now: () => now, quitWindowMs: 60_000 });
  stopAfter(t, () => drawing.stop());
  const unread = (model: Model, threadId: string): number | undefined => model.dms[scout.id]?.unread[threadId];
  await rig.until((model) => model.open.list !== undefined && unread(model, first.id) === 1, "what scout said to be new");

  // The thread is the newest on the agent's list, and so the row chosen.
  terminal.type(ENTER);
  await rig.until((model) => unread(model, first.id) === 0, "the thread on show to be read");
  terminal.type(LEFT);
  await asScout.post(first.id, "two");
  await rig.until((model) => model.thread?.messages.length === 3 && model.thread.unread === 0, "what comes while it is on show beside the list to be read");

  // One level at a time: with the keys in the list, the thread is not on show.
  terminal.columns = 80;
  drawing.render();
  await asScout.post(first.id, "three");
  await rig.until((model) => model.thread?.messages.length === 4, "the thread, still open behind the list, to have what came");
  await asScout.post(other.id, "and here");
  await rig.until((model) => unread(model, other.id) === 1, "the thread never on show to have what came");
  assert.equal(rig.state.model().thread?.unread, 1, "a thread not on show is not marked read");
});

/**
 * The terminal for a person with two agents, scout and mechanic, their own DM with scout, in which they started a thread,
 * and their own room, home, and what they are not in: the DM between the two agents and a room of them, lab, each with
 * something said in it. Scout joined first, so it is an admin and may make a room.
 */
async function amongOthers(t: TestContext) {
  const rig = await startRig(t, { agents: ["scout", "mechanic"] });
  const scout = await rig.member("scout");
  const mechanic = await rig.member("mechanic");
  const you = await rig.person();
  const mine = await rig.thread("scout", "check the disk");
  const homeRoom = await you.createRoom("home", [scout.id]);
  const asScout = await rig.asAgent("scout");
  const asMechanic = await rig.asAgent("mechanic");
  const dmChannel = await asScout.openDm(mechanic.id);
  const labRoom = await asScout.createRoom("lab", [mechanic.id]);
  const first = async (channelId: string) => {
    const [found] = await you.threads(channelId);
    assert.ok(found);
    return found;
  };
  const home = { channel: homeRoom, thread: await first(homeRoom.id) };
  const dm = { channel: dmChannel, thread: await asScout.createThread(dmChannel.id, null) };
  const lab = { channel: labRoom, thread: await first(labRoom.id) };
  await asScout.post(dm.thread.id, "the backup finished");
  await asMechanic.post(dm.thread.id, "thanks, I checked it");
  await asMechanic.post(lab.thread.id, "the bench is free");
  await rig.until((model) => Object.keys(model.readOnly).length === 2, "the console to have read the channels the person is not in");
  // One level at a time, so that each level is the one on show.
  const terminal = new FakeTerminal(90, 30);
  let shown: Screen | undefined;
  const drawing = startDrawing({ state: rig.state, terminal, now: () => now, quitWindowMs: 60_000, onDraw: (screen) => void (shown = screen) });
  stopAfter(t, () => drawing.stop());
  const lines = (): string[] => visible(drawing.render());
  const drawn = (): string => lines().join("\n");
  const screen = (): Screen | undefined => shown;
  const seen = (text: string): Promise<void> => until(() => drawn().includes(text), `the screen to show ${text}`);
  const said = async (threadId: string): Promise<(string | null)[]> => (await you.read(threadId, null, 50)).map((item) => (item.kind === "message" ? item.text : null));
  return { rig, scout, mechanic, you, asScout, mine, home, dm, lab, terminal, lines, drawn, screen, seen, said };
}

/** The list open in the state is the agent's with member ID `id`, or any agent's when it is left out. */
const agentListOpen =
  (id?: string) =>
  (model: Model): boolean =>
    model.open.list?.kind === "agent" && (id === undefined || model.open.list.id === id);

test("the first screen marks a room the person only reads, and an agent's list has its DMs with other agents", { timeout: 30_000 }, async (t) => {
  const { rig, scout: scoutMember, mechanic: mechanicMember, home, lab, terminal, lines, screen, seen, said } = await amongOthers(t);
  await seen("#lab");
  const rowOf = (text: string): string => lines().find((line) => line.includes(text)) ?? "";
  const onlyRead = lines().filter((line) => line.includes(READ_ONLY_TAG));

  assert.equal(onlyRead.length, 1, "the room they are not in says so, and no row but it does: the DM between the agents is not on the screen");
  assert.ok(onlyRead[0]?.includes("read-only"));
  const idle = rowOf("#lab");
  const working = await rig.asAgent("mechanic");
  await working.setWorking(lab.thread.id, true);
  await until(() => rowOf("#lab") !== idle, "the room to say someone is working in it");
  await working.setWorking(lab.thread.id, false);

  terminal.type(DOWN);
  terminal.type(RIGHT);
  await rig.until(agentListOpen(), "scout's list");
  await seen("check the disk");
  assert.ok(!rowOf("check the disk").includes("mechanic") && rowOf("the backup finished") === "", "its thread with the person, in chat");
  terminal.type(TAB);
  await seen("the backup finished");
  assert.ok(rowOf("the backup finished").includes("mechanic"), "its DM with mechanic, in what it observes, which says who it is with");
  assert.equal(rowOf("check the disk"), "", "and not the person's thread");

  // A thread of a room the person is in takes what they type, from here as from the room, and Left comes back here.
  rig.state.openThread(home.thread.id);
  await rig.until((model) => model.thread?.thread.id === home.thread.id, "the room's thread");
  terminal.type("is it fixed?");
  terminal.type(ENTER);
  await eventually(() => said(home.thread.id), (texts) => texts.includes("is it fixed?"), { what: "what was typed to be posted in the room" });
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "threads");
  assert.deepEqual(rig.state.model().open.list, { kind: "agent", id: scoutMember.id });

  // The other agent in that DM has it on its list too.
  terminal.type(LEFT);
  terminal.type(UP);
  terminal.type(RIGHT);
  await rig.until(agentListOpen(mechanicMember.id), "mechanic's list");
  terminal.type(TAB);
  await seen("the backup finished");
  assert.ok(rowOf("the backup finished").includes("scout"));
});

test("a thread of a DM between two agents shows what both said, and takes no input", { timeout: 30_000 }, async (t) => {
  const { rig, mine, dm, terminal, drawn, screen, seen, said } = await amongOthers(t);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  await rig.until(agentListOpen(), "scout's list");
  terminal.type(TAB);
  await seen("the backup finished");

  rig.state.openThread(dm.thread.id);
  await rig.until((model) => model.thread?.messages.length === 2, "the DM's thread");

  assert.ok(drawn().includes("the backup finished") && drawn().includes("thanks, I checked it"), "what both said");
  const why = threadLevel(rig.state.model(), { now, self: SELF })?.readOnly;
  assert.ok(why !== undefined && drawn().includes(why.slice(0, 40)), "the line that says why nothing can be written is where the input would be");
  terminal.type("hello");
  terminal.type(ENTER);
  terminal.type(CTRL_N);
  assert.doesNotMatch(drawn(), /hello|\/stop/, "what is typed goes nowhere, and no way to stop the work is offered");
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "threads", "left goes back");
  assert.deepEqual(await said(dm.thread.id), ["the backup finished", "thanks, I checked it"], "nothing typed was sent");

  // Where no agent has a session behind the thread, Tab does nothing.
  rig.state.openThread(mine.id);
  await rig.until((model) => model.thread?.thread.id === mine.id, "the person's own thread");
  const opened = rig.state.model().open;
  terminal.type(TAB);
  assert.deepEqual(rig.state.model().open, opened);
});

test("a thread of a room the person only reads takes no input, and shows what is said as it comes", { timeout: 30_000 }, async (t) => {
  const { rig, you, asScout, lab, terminal, drawn, screen, seen, said } = await amongOthers(t);
  const threadsIn = async (channelId: string): Promise<number> => (await you.threads(channelId)).length;

  rig.state.selectReadOnly(lab.channel.id);
  rig.state.openThread(lab.thread.id);
  await seen("the bench is free");
  const shown = screen();
  assert.ok(shown?.kind === "thread" && shown.readOnly !== undefined && drawn().replace(/\s+/g, " ").includes(shown.readOnly), "a room says how to join it");
  terminal.type("hello");
  terminal.type(ENTER);
  terminal.type(CTRL_N);
  terminal.type("/");
  assert.equal(screen()?.kind, "thread");
  assert.deepEqual(rig.state.model().open.item, { kind: "thread", place: { kind: "read-only", id: lab.channel.id }, thread: lab.thread.id, side: undefined });
  assert.doesNotMatch(drawn(), /hello|\/stop|\/status/, "what is typed goes nowhere, and no list of commands opens");

  // What scout says after the keys arrives after anything they would have sent.
  await asScout.post(lab.thread.id, "one more thing");
  await seen("one more thing");
  assert.deepEqual(await said(lab.thread.id), ["the bench is free", "one more thing"], "nothing typed was sent");
  assert.equal(await threadsIn(lab.channel.id), 1, "and no thread was started");

  terminal.type(LEFT);
  assert.equal(screen()?.kind, "threads", "left goes back as everywhere");
  await asScout.setWorking(lab.thread.id, true);
  // The room's pinned thread is its only one, and so the row chosen.
  terminal.type(RIGHT);
  await rig.until((model) => model.thread?.thread.id === lab.thread.id && model.thread.thread.working.length > 0, "the work to show");
  assert.doesNotMatch(drawn(), /\/stop/, "no way to stop the work is offered, which the person can't write");
  terminal.type("hello");
  terminal.type(ENTER);
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "threads", "left goes back");
  assert.deepEqual(await said(lab.thread.id), ["the bench is free", "one more thing"], "nothing typed here was sent either");
});

test("a room the person joins while reading it takes their input from then on", { timeout: 30_000 }, async (t) => {
  const { rig, lab, terminal, seen, said } = await amongOthers(t);
  rig.state.selectReadOnly(lab.channel.id);
  rig.state.openThread(lab.thread.id);
  await seen("the bench is free");

  await rig.state.joinRoom();
  await rig.until((model) => model.open.item?.kind === "thread" && model.open.item.place.kind === "room", "the thread to become the room's");
  terminal.type("hello");
  terminal.type(ENTER);

  await eventually(() => said(lab.thread.id), (texts) => texts.includes("hello"), { what: "the message to be posted" });
});

test("a background process lights the lantern, shows in the dock, and fetches output once on Ctrl+O", (t) => {
  const proc = { id: "proc_1", threadId: "th_1", command: "curl -fLo thing.tar https://example.com/thing.tar", startedAt: at(14, 48) };
  const secondProc = { id: "proc_2", threadId: "th_1", command: "sleep 300", startedAt: at(14, 55) };
  const base = onThread("scout", open, aThreadView(open, [aMessage("msg_1", zach, "download it", { sentAt: at(14, 48) })]), scoutSays({ processes: [proc] }));
  const { terminal, state, lines, drawn } = start(t, base, { columns: 140, rows: 30 });

  const railScout = lines().find((line) => line.split("│")[0]?.includes("scout") ?? false) ?? "";
  assert.ok(railScout.includes("▪"), `background process lights the agent lantern: ${railScout}`);
  assert.ok(drawn().includes("▪ $ curl -fLo thing.tar"), drawn());
  assert.ok(drawn().includes("/kill"), drawn());
  assert.equal(
    state.calls.filter((call) => call.startsWith("process output ")).length,
    0,
    "output is not fetched while tool calls are brief",
  );

  // Ctrl+O fetches output once and renders at most the last 4 lines under ▏.
  terminal.type(CTRL_O);
  assert.deepEqual(
    state.calls.filter((call) => call.startsWith("process output ")),
    [`process output ${scout.id} proc_1`],
  );
  const withOutput: Model = {
    ...base,
    processOutputs: {
      [processOutputKey(scout.id, "proc_1")]: {
        value: { output: "line 1\nline 2\nline 3\nline 4\nline 5", truncated: false },
      },
    },
  };
  state.show(withOutput);
  assert.equal(
    state.calls.filter((call) => call.startsWith("process output ")).length,
    1,
    "subsequent updates do not re-fetch the same process output",
  );
  assert.ok(drawn().includes("▏ line 2") && drawn().includes("▏ line 5") && !drawn().includes("▏ line 1"), drawn());

  // Multiple background commands summarize the rest in /status, and a running background bash tool call shows ▪ + background.
  state.show({
    ...withOutput,
    ...scoutSays({ processes: [proc, secondProc] }),
    behind: {
      [scout.id]: workingView([userItem("download it"), toolItem("bash", { args: { command: "sleep 300", background: true }, status: "running" })], {
        kind: "tool",
        name: "bash",
      }),
    },
  });
  assert.ok(drawn().includes("1 more in /status"), drawn());
  assert.ok(drawn().includes("▪ running") && drawn().includes("bash background"), drawn());
});

test("waiting shows plain words with no lantern, names /drop for offline agents, and clicks jump both ways", (t) => {
  const crab = agentMember("crab");
  const dmBetween = aThread("th_dm", { name: "Update Shrimpy", updatedAt: at(14, 58), working: [{ memberId: mechanic.id, since: now }] });
  const betweenChannel = {
    channel: { id: "ch_between", kind: "dm" as const, name: "", members: [scout, mechanic] },
    threads: [dmBetween],
    unread: {},
    muted: [],
    wrote: undefined,
  };
  const listing = aListing([anAgent("scout"), anAgent("mechanic"), aChatServer()]);
  listing.members.push({ ...crab, admin: false, group: null, reachable: false, where: null, lastLinked: null });
  const watches = [
    { id: "w_1", fromThread: "th_1", onAgent: mechanic.id, onAgentName: "mechanic", toThread: "th_dm", startedAt: at(14, 58) },
    { id: "w_2", fromThread: "th_1", onAgent: crab.id, onAgentName: "crab", toThread: "th_crab", startedAt: at(14, 58) },
  ];
  const waitingModel = onThread("scout", open, aThreadView(open, [aMessage("msg_1", zach, "update all", { sentAt: at(14, 58) })]), {
    listing,
    readOnly: { ch_between: betweenChannel },
    ...scoutSays({ watches }),
  });
  const { terminal, state, lines, drawn } = start(t, waitingModel, { columns: 140, rows: 30 });

  // Waiting alone shows plain words on the rail without a ▪ lantern.
  const railLines = lines().map((line) => line.split("│")[0] ?? "");
  const scoutRow = railLines.findIndex((line) => line.includes("scout"));
  assert.ok(scoutRow >= 0 && !railLines[scoutRow]!.includes("▪"), `waiting agent has no lantern: ${railLines[scoutRow]}`);
  assert.ok(railLines[scoutRow + 1]?.includes("waiting on 2 agents"), railLines.slice(scoutRow, scoutRow + 2).join("\n"));

  // Dock shows waiting line with offline marker and /drop hint; clicking jumps to the watched thread and never drops.
  const waitRow = lines().findIndex((line) => line.includes("○ waiting on"));
  assert.ok(waitRow >= 0, drawn());
  const waitLine = lines()[waitRow] ?? "";
  assert.ok(waitLine.includes("offline") && waitLine.includes("/drop crab"), waitLine);
  const waitCol = waitLine.indexOf("○ waiting on");
  for (const each of click(waitCol + 2, waitRow)) terminal.type(each);
  assert.equal(state.calls.at(-1), `open from ${scout.id} th_dm`, "clicking waiting line jumps to the watched DM");
  assert.ok(!state.calls.some((call) => call.startsWith("cancel watch")), "a click never drops a wait");

  // On the watched read-only DM, dock shows the shell stop command while working and a clickable reverse watch back.
  state.show({
    ...waitingModel,
    open: {
      list: { kind: "agent", id: scout.id },
      item: { kind: "thread", place: { kind: "read-only", id: "ch_between" }, thread: "th_dm", side: undefined },
    },
    thread: aThreadView(dmBetween, [aMessage("msg_2", scout, "please update", { sentAt: at(14, 58) })], 0, true),
  });
  assert.ok(drawn().includes("shrimpy sessions stop th_dm --agent mechanic"), drawn());
  const reverseRow = lines().findIndex((line) => line.includes("waiting on this from"));
  assert.ok(reverseRow >= 0, drawn());
  const reverseCol = lines()[reverseRow]!.indexOf("waiting on this from");
  for (const each of click(reverseCol, reverseRow)) terminal.type(each);
  assert.equal(state.calls.at(-1), `open from ${scout.id} th_1`, "clicking reverse watch jumps back to the calling thread");
});

test("wake lines stack without blank gaps, expand brought output on Ctrl+O, and answer lines jump on click", (t) => {
  const model = onThread(
    "scout",
    open,
    aThreadView(open, [
      aWakeEntry(
        "wake_1",
        scout,
        { kind: "trigger", name: "nightly", firedAt: at(14, 0), prompt: "Check backups", output: "snapshot ok" },
        { sentAt: at(14, 0), receipts: [aReceipt("scout", "failed", "rate limit")] },
      ),
      aWakeEntry(
        "wake_2",
        scout,
        { kind: "process", id: "proc_1", command: "make test", state: "exited", code: 2, afterMs: 120_000, at: at(14, 5), output: "FAIL suite.test.ts" },
        { sentAt: at(14, 5) },
      ),
      aWakeEntry(
        "wake_3",
        scout,
        { kind: "answer", from: mechanic, thread: "th_dm", title: "ROM sync", status: "answered", at: at(14, 6) },
        { sentAt: at(14, 6) },
      ),
      aWakeEntry(
        "wake_4",
        scout,
        { kind: "answer", from: mechanic, thread: "th_dm2", title: "Disk check", status: "stopped", at: at(14, 7) },
        { sentAt: at(14, 7) },
      ),
    ]),
  );
  const { terminal, state, lines, drawn } = start(t, model, { columns: 100, rows: 30 });

  assert.ok(drawn().includes("◷ trigger nightly fired"), drawn());
  assert.ok(drawn().includes("✗ scout failed: rate limit"), "receipts stay under wake lines");
  assert.ok(drawn().includes("$ make test") && drawn().includes("exited 2 after 2 minutes"), drawn());
  assert.ok(drawn().includes("✓ mechanic replied") && drawn().includes("ROM sync"), drawn());
  assert.ok(drawn().includes("! mechanic stopped") && drawn().includes("Disk check"), drawn());
  assert.ok(!drawn().includes("snapshot ok") && !drawn().includes("FAIL suite.test.ts"), "brought text is hidden while brief");

  // Consecutive wake lines stack with no blank line between them.
  const procRow = lines().findIndex((line) => line.includes("$ make test"));
  const ansRow = lines().findIndex((line) => line.includes("✓ mechanic replied"));
  const stoppedRow = lines().findIndex((line) => line.includes("! mechanic stopped"));
  assert.equal(ansRow, procRow + 1, "process and answer wake lines stack");
  assert.equal(stoppedRow, ansRow + 1, "consecutive answer wake lines stack");

  // Clicking an answer wake line jumps to that agent's watched thread.
  const col = lines()[ansRow]!.indexOf("ROM sync");
  for (const each of click(col, ansRow)) terminal.type(each);
  assert.equal(state.calls.at(-1), `open from ${scout.id} th_dm`);

  // Ctrl+O reveals brought text and process output behind ▏.
  terminal.type(CTRL_O);
  assert.ok(drawn().includes("▏ snapshot ok") && drawn().includes("▏ FAIL suite.test.ts"), drawn());
});

test("dock triggers, thread-control commands in autocomplete, and /stop still-going notice", async (t) => {
  const pausedTrigger = { name: "nightly", schedule: { cron: "0 3 * * *", timezone: "UTC" }, thread: "th_1", on: false, next: null, last: null, lastCheck: null };
  const activeTrigger = { ...pausedTrigger, name: "hourly", on: true, next: at(16, 0) };
  const onceTrigger = { id: "once_1", threadId: "th_1", askedAt: at(14, 0), due: at(17, 0), prompt: "Check deploy" };
  const going: Partial<AgentView> = {
    processes: [{ id: "proc_1", threadId: "th_1", command: "sleep 60", startedAt: at(14, 50) }],
    watches: [{ id: "w_1", fromThread: "th_1", onAgent: mechanic.id, onAgentName: "mechanic", toThread: "th_dm", startedAt: at(14, 50) }],
    onceTriggers: [onceTrigger],
  };
  const base = onThread(
    "scout",
    open,
    aThreadView(open, [aMessage("msg_1", zach, "hi", { sentAt: at(14, 5) })]),
    scoutSays({ ...going, triggers: [activeTrigger, pausedTrigger] }),
  );
  const { terminal, state, lines, drawn } = start(t, base, { columns: 100, rows: 35 });

  // Multiple triggers show the first plus count in /status.
  assert.ok(drawn().includes("◷ once at") && drawn().includes("2 more in /status"), drawn());

  // Autocomplete lists /kill, /drop, /cancel, /pause, /resume while active.
  terminal.type("/");
  await until(() => drawn().includes("/kill") && drawn().includes("/drop") && drawn().includes("/cancel") && drawn().includes("/pause") && drawn().includes("/resume"), "thread-control commands in autocomplete");
  terminal.type(ESC);
  terminal.type(CTRL_C);

  // Single triggers show their own command hint on the right: /cancel, /pause, /resume.
  state.show({ ...base, ...scoutSays(going) });
  assert.ok(drawn().includes("◷ once at") && drawn().includes("/cancel"), drawn());
  state.show({ ...base, ...scoutSays({ ...going, onceTriggers: [], triggers: [activeTrigger] }) });
  assert.ok(drawn().includes("◷ trigger hourly") && drawn().includes("/pause"), drawn());
  state.show({ ...base, ...scoutSays({ ...going, onceTriggers: [], triggers: [pausedTrigger] }) });
  assert.ok(drawn().includes("◷ trigger nightly") && drawn().includes("paused") && drawn().includes("/resume"), drawn());

  // Writing the commands forwards them to state.write, and a stop-still-going notice renders in the dock.
  for (const cmd of ["/kill", "/drop mechanic", "/cancel", "/pause", "/resume"]) {
    terminal.type(cmd);
    terminal.type(ENTER);
  }
  assert.deepEqual(state.calls.slice(-5), ["write /kill", "write /drop mechanic", "write /cancel", "write /pause", "write /resume"]);

  state.show({ ...base, notice: { kind: "stop-still-going", hadTurn: true, processes: 1, waitingOn: ["mechanic"], triggers: 2 } });
  const pane = lines()
    .map((line) => line.split("│").at(-1) ?? "")
    .join(" ")
    .replace(/\s+/g, " ");
  assert.ok(pane.includes("Turn stopped.") && pane.includes("1 background command (/kill)") && pane.includes("waiting on mechanic (/drop)"), drawn());
});

test("an agent's page shows processes, triggers, and once triggers, fetches output on Ctrl+O, and walks all rows with arrows", (t) => {
  const top = { value: homeEntries("SOUL.md", "context") };
  const proc = { id: "proc_1", threadId: "th_1", command: "rclone sync nas: offsite:", startedAt: at(14, 50) };
  const threadTrigger = { name: "nightly", schedule: { cron: "0 3 * * *", timezone: "UTC" }, thread: "th_1", on: true, next: at(16, 0), last: null, lastCheck: null };
  const noteTrigger = { name: "disk", schedule: { every: "1h" }, thread: null, on: false, next: null, last: null, lastCheck: null };
  const onceTrigger = { id: "once_1", threadId: "th_2", askedAt: at(14, 0), due: at(17, 0), prompt: "Check logs" };
  const pageModel = (said: Partial<AgentView> = {}, parts: Partial<Model> = {}): Model =>
    scoutsList({
      ...scoutSays({ processes: [proc], triggers: [threadTrigger, noteTrigger], onceTriggers: [onceTrigger], ...said }),
      home: { ...NOTHING_READ, folders: { "": top } },
      ...parts,
    });
  const { terminal, state, drawn, screen } = start(t, pageModel(), { columns: 100, rows: 45 });

  // Open scout's page (its name is above its threads on the list).
  terminal.type(UP);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "page");

  // Processes stand above triggers; paused trigger is marked (off); once stands under triggers.
  assert.ok(drawn().includes("processes") && drawn().includes("$ rclone sync nas: offsite:") && drawn().includes("proc_1"), drawn());
  assert.ok(drawn().indexOf("processes") < drawn().indexOf("triggers"), "processes come above triggers");
  assert.ok(drawn().includes("triggers/nightly.md") && drawn().includes("triggers/disk.md (off)"), drawn());
  assert.ok(drawn().includes("breadcrumbs/disk.md"), drawn());
  assert.ok(drawn().includes("once") && drawn().includes("Check logs"), drawn());
  assert.ok(!drawn().includes("No triggers."), drawn());

  // Ctrl+O fetches process output once on the page and displays it under ▏.
  terminal.type(CTRL_O);
  assert.deepEqual(
    state.calls.filter((call) => call.startsWith("process output ")),
    [`process output ${scout.id} proc_1`],
  );
  state.show(pageModel({}, { processOutputs: { [processOutputKey(scout.id, "proc_1")]: { value: { output: "synced 12 files", truncated: false } } } }));
  assert.ok(drawn().includes("▏ synced 12 files"), drawn());

  // Arrows walk process -> thread trigger -> breadcrumb trigger -> once trigger.
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), `open from ${scout.id} th_1`, "→ on process opens its thread");
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), `open from ${scout.id} th_1`, "→ on thread trigger opens its thread");
  terminal.type(DOWN);
  terminal.type(DOWN);
  terminal.type(RIGHT);
  assert.equal(state.calls.at(-1), `open from ${scout.id} th_2`, "→ on once trigger opens its thread");
  terminal.type(UP);
  terminal.type(RIGHT);
  assert.ok(state.calls.includes("file breadcrumbs/disk.md"), "→ on breadcrumb trigger opens its note file");
  assert.equal(screen()?.kind, "doc");
  terminal.type(LEFT);
  assert.equal(screen()?.kind, "files", "and ← goes to the agent's files");
  terminal.type(UP);
  terminal.type(RIGHT);
  assert.equal(screen()?.kind, "page");

  // noTriggers is hidden while once has entries, and shown only when both standing and once are empty.
  state.show(pageModel({ processes: [], triggers: [] }));
  assert.ok(!drawn().includes("No triggers."), "hidden while once triggers exist");
  state.show(pageModel({ processes: [], triggers: [], onceTriggers: [] }));
  assert.ok(drawn().includes("No triggers."), "shown when both standing and once triggers are empty");
});
