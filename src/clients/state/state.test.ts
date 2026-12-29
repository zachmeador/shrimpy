import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_MESSAGE_LENGTH } from "../../contracts/chat/index.ts";
import { linkTestAgent, startTestGateway } from "../../contracts/gateway/testing/index.ts";
import { stopAfter, within } from "../../lib/testing/index.ts";
import { agentEntries, draftKey, type Model, mutedIn } from "./index.ts";
import { servingHome, startRig } from "./testing/index.ts";

/*
 * A client's state against the real gateway and chat server, in processes of their own, with small agents' programs
 * linked to the gateway that serve nothing but their presence and work in chat through their links. What an agent's
 * sessions show is in the tests that open the console from the command line, on agents that run a model.
 */

const timeout = 30_000;

const textsOf = (model: Model): string[] =>
  model.thread?.messages.flatMap((item) => (item.kind === "message" ? [item.text] : [])) ?? [];

/** An agent's list or a room's is open: the person chose one, or was taken to the only agent. */
const listOpen = (model: Model): boolean => model.open.list !== undefined;

test("with one agent it goes straight to that agent's list", { timeout }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");

  const model = await rig.until(listOpen, "the only agent's list");

  assert.deepEqual(model.open, { list: { kind: "agent", id: scout.id }, item: undefined });
  assert.deepEqual(model.gateway, { state: "up" });
});

test("with several agents it lists each, whether it runs and whether it is working", { timeout }, async (t) => {
  const rig = await startRig(t, { agents: ["scout", "mechanic"] });
  const thread = await rig.thread("scout", "check the disk");
  await rig.dm("mechanic");

  const listed = await rig.until((model) => agentEntries(model).length === 2, "both agents to be listed");
  assert.deepEqual(listed.open, { list: undefined, item: undefined }, "with a choice, the person makes it");
  assert.deepEqual(
    agentEntries(listed).map((entry) => [entry.name, entry.running, entry.working]),
    [
      ["mechanic", true, false],
      ["scout", true, false],
    ],
  );
  const working = await rig.asAgent("scout");
  await working.setWorking(thread.id, true);

  await rig.until((model) => agentEntries(model).find((entry) => entry.name === "scout")?.working === true, "scout to be working");
  assert.equal(agentEntries(rig.state.model()).find((entry) => entry.name === "mechanic")?.working, false);
  await working.setWorking(thread.id, false);
  await rig.until((model) => agentEntries(model).every((entry) => !entry.working), "scout to be done");

  // An agent that stops running stays on the list, said not to run.
  await rig.agents.mechanic?.stop();
  const stopped = await rig.until((model) => agentEntries(model).some((entry) => entry.name === "mechanic" && !entry.running), "mechanic to stop running");
  assert.deepEqual(agentEntries(stopped).map((entry) => entry.name), ["mechanic", "scout"]);
});

test("an agent the person has not talked to has no threads, and viewing it makes none", { timeout }, async (t) => {
  const rig = await startRig(t);
  await rig.until((model) => listOpen(model) && model.chat.state === "up", "the agent's list");

  // The person's channels come after a round trip to chat, by which a DM that viewing made would be there.
  assert.deepEqual(await (await rig.person()).channels(), []);
  assert.deepEqual(rig.state.model().dms, {});
});

test("an open thread follows what is said in it, here and elsewhere", { timeout }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");
  const thread = await rig.thread("scout", "first");
  await rig.until(listOpen, "the agent's list");

  rig.state.openThread(thread.id);

  await rig.until((model) => textsOf(model).length === 1, "the thread's view");
  await (await rig.asAgent("scout")).post(thread.id, "second");
  await rig.until((model) => textsOf(model).length === 2, "the agent's reply");
  assert.deepEqual(textsOf(rig.state.model()), ["first", "second"]);
  const dm = { kind: "agent", id: scout.id } as const;
  assert.deepEqual(rig.state.model().open, { list: dm, item: { kind: "thread", place: dm, thread: thread.id, side: undefined } });
});

test("a thread that cannot be opened says so, in chat's words", { timeout }, async (t) => {
  const rig = await startRig(t);
  await rig.until(listOpen, "the agent's list");

  rig.state.openThread("th_nothing");

  const model = await rig.until((each) => each.notice !== undefined, "the notice");
  assert.ok(model.notice?.kind === "not-opened" && "said" in model.notice.problem && model.notice.problem.said.includes("th_nothing"), JSON.stringify(model.notice));
});

test("saying something posts it as the person, and a new thread is made with its first message", { timeout }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");
  const thread = await rig.thread("scout", "first");
  await rig.until(listOpen, "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");

  assert.equal(await rig.state.send("and this"), true);
  await rig.until((model) => textsOf(model).length === 2, "the new message in the view");
  const [, posted] = await (await rig.person()).read(thread.id, null, 10);
  assert.ok(posted?.kind === "message");
  assert.deepEqual([posted.author.id, posted.text], [(await rig.person()).me.id, "and this"]);

  rig.state.startThread();
  const dm = { kind: "agent", id: scout.id } as const;
  const { list, item } = rig.state.model().open;
  assert.deepEqual([list, item?.place, item?.thread, item?.side], [dm, dm, undefined, undefined]);
  assert.equal(await rig.state.send("a fresh topic"), true);
  const started = await rig.until((each) => each.open.item?.kind === "thread" && each.open.item.thread !== undefined, "the new thread to open");
  assert.ok(started.open.item?.kind === "thread" && started.open.item.thread !== thread.id);
  await rig.until((each) => textsOf(each).join() === "a fresh topic", "the first message in the view");
  await rig.until((each) => each.dms[scout.id]?.threads.some((one) => one.preview === "a fresh topic") === true, "the thread to be listed");
});

test("what is written in a new thread while its first message is sent goes with the thread it makes, and the next new thread starts empty", { timeout }, async (t) => {
  const rig = await startRig(t);
  await rig.until(listOpen, "the agent's list");
  const drafts = rig.state.drafts<string>();
  const draftInOpen = (): string | undefined => {
    const { item } = rig.state.model().open;
    assert.ok(item !== undefined);
    return drafts.get(draftKey(item));
  };

  rig.state.startThread();
  const fresh = rig.state.model().open.item;
  assert.ok(fresh !== undefined);
  const sending = rig.state.send("a fresh topic");
  drafts.set(draftKey(fresh), "and one more thing");
  assert.equal(await sending, true);

  assert.notEqual(rig.state.model().open.item?.thread, undefined, "the thread it made is open");
  assert.equal(draftInOpen(), "and one more thing");
  rig.state.startThread();
  assert.equal(draftInOpen(), undefined);
});

test("what is written in a new thread while its first message is sent goes with that thread when a new thread is started elsewhere meanwhile", { timeout }, async (t) => {
  const rig = await startRig(t, { agents: ["scout", "mechanic"] });
  const scout = await rig.member("scout");
  const mechanic = await rig.member("mechanic");
  await rig.until((model) => agentEntries(model).length === 2, "both agents to be listed");
  const drafts = rig.state.drafts<string>();
  const withScout = { kind: "agent", id: scout.id } as const;

  rig.state.selectAgent(scout.id);
  rig.state.startThread();
  const sending = rig.state.send("a fresh topic");
  drafts.set(draftKey({ place: withScout, thread: undefined }), "and one more thing");
  rig.state.startThread({ kind: "agent", id: mechanic.id });
  assert.equal(await sending, true);

  const listed = await rig.until((model) => model.dms[scout.id]?.threads.some((one) => one.preview === "a fresh topic") === true, "the thread to be listed");
  const made = listed.dms[scout.id]?.threads.find((one) => one.preview === "a fresh topic");
  assert.ok(made !== undefined);
  assert.equal(drafts.get(draftKey({ place: withScout, thread: made.id })), "and one more thing");
  assert.equal(drafts.get(draftKey({ place: withScout, thread: undefined })), undefined);
});

test("two new threads with the same agent keep their messages and drafts apart when their first messages overlap", { timeout }, async (t) => {
  const rig = await startRig(t);
  const you = await rig.person();
  const dm = await rig.dm("scout");
  await rig.until(listOpen, "the agent's list");
  const drafts = rig.state.drafts<string>();
  let uploading!: () => void;
  const upload = new Promise<void>((resolve) => (uploading = resolve));
  const notes = {
    name: "notes.txt",
    mediaType: "text/plain",
    get bytes() {
      uploading();
      return new TextEncoder().encode("notes");
    },
  };

  rig.state.startThread();
  const first = rig.state.send("Topic A", [notes]);
  rig.state.startThread();
  await upload;
  const fresh = rig.state.model().open.item;
  assert.ok(fresh !== undefined);
  const second = rig.state.send("Topic B");
  drafts.set(draftKey(fresh), "More on B");
  assert.deepEqual(await Promise.all([first, second]), [true, true]);

  const open = rig.state.model().open.item?.thread;
  assert.ok(open !== undefined);
  const threads = await you.threads(dm);
  assert.equal(threads.length, 2);
  const other = threads.find((thread) => thread.id !== open);
  assert.ok(other !== undefined);
  const posted = async (id: string): Promise<(string | null)[]> => (await you.read(id, null, 10)).map((item) => (item.kind === "message" ? item.text : null));
  assert.deepEqual(await posted(other.id), ["Topic A"]);
  assert.deepEqual(await posted(open), ["Topic B"]);
  assert.deepEqual([...drafts], [[draftKey({ place: fresh.place, thread: open }), "More on B"]]);
});

test("messages sent in a new thread before its first message is posted all go in the thread it makes, in the order they were sent", { timeout }, async (t) => {
  const rig = await startRig(t);
  const you = await rig.person();
  const dm = await rig.dm("scout");
  await rig.until(listOpen, "the agent's list");
  const notes = { name: "notes.txt", mediaType: "text/plain", bytes: new TextEncoder().encode("the tide is out") };

  rig.state.startThread();
  assert.deepEqual(await Promise.all([rig.state.send("here are my notes", [notes]), rig.state.send("what do you think?")]), [true, true]);

  const threads = await you.threads(dm);
  assert.deepEqual(
    threads.map((thread) => thread.id),
    [rig.state.model().open.item?.thread],
  );
  const [made] = threads;
  assert.ok(made !== undefined);
  assert.deepEqual(
    (await you.read(made.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null)),
    ["here are my notes", "what do you think?"],
  );
});

test("what was typed in a new thread is kept under the thread it became once its first message is posted", { timeout }, async (t) => {
  const rig = await startRig(t, { sendMs: 300 });
  await rig.until((model) => listOpen(model) && model.chat.state === "up", "the chat server");
  rig.state.startThread();
  const fresh = rig.state.model().open.item;
  assert.ok(fresh !== undefined);
  assert.equal(rig.state.draftKeyOf(fresh), draftKey(fresh));
  const stop = rig.state.subscribe((model) => {
    if (model.open.item?.thread === undefined) return;
    rig.chat.freeze();
    stop();
  });
  stopAfter(t, () => rig.chat.thaw());

  assert.deepEqual(await Promise.all([rig.state.send("a fresh topic"), rig.state.send("and one more thing")]), [true, false]);

  const made = rig.state.model().open.item?.thread;
  assert.ok(made !== undefined);
  assert.equal(rig.state.draftKeyOf(fresh), draftKey({ place: fresh.place, thread: made }));
});

test("a message sent while an earlier one's files upload is posted after it", { timeout }, async (t) => {
  const rig = await startRig(t);
  const thread = await rig.thread("scout", "first");
  await rig.until(listOpen, "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");
  const notes = { name: "notes.txt", mediaType: "text/plain", bytes: new TextEncoder().encode("the tide is out") };

  assert.deepEqual(await Promise.all([rig.state.send("here are my notes", [notes]), rig.state.send("what do you think?")]), [true, true]);

  assert.deepEqual(
    (await (await rig.person()).read(thread.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null)),
    ["first", "here are my notes", "what do you think?"],
  );
});

test("a message that is not sent takes the ones sent after it in its thread with it, latest first, and the next one goes", { timeout }, async (t) => {
  const rig = await startRig(t);
  const thread = await rig.thread("scout", "first");
  await rig.until(listOpen, "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");
  const posted = async (): Promise<(string | null)[]> => (await (await rig.person()).read(thread.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null));
  const answered: string[] = [];
  const send = async (text: string): Promise<boolean> => {
    const sent = await rig.state.send(text);
    answered.push(text);
    return sent;
  };

  const tooLong = "x".repeat(MAX_MESSAGE_LENGTH + 1);
  assert.deepEqual(await Promise.all([send(tooLong), send("and this")]), [false, false]);

  assert.deepEqual(answered, ["and this", tooLong]);
  assert.equal(rig.state.model().notice?.kind, "not-sent");
  assert.deepEqual(await posted(), ["first"]);
  assert.equal(await rig.state.send("and now this"), true);
  assert.deepEqual(await posted(), ["first", "and now this"]);
});

test("a message goes with the person's files, which read back from chat, and a command takes none", { timeout }, async (t) => {
  const rig = await startRig(t);
  const thread = await rig.thread("scout", "first");
  await rig.until(listOpen, "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");

  const notes = { name: "notes.txt", mediaType: "text/plain", bytes: new TextEncoder().encode("the tide is out") };
  assert.equal(await rig.state.write("/status", [notes]), false);
  assert.equal(rig.state.model().notice?.kind, "files-with-command");
  assert.equal(await rig.state.write("", [notes]), true);
  const model = await rig.until((each) => (each.thread?.messages.length ?? 0) === 2, "the message with its file");
  const second = model.thread?.messages[1];
  const [file] = second?.kind === "message" ? second.attachments : [];
  assert.deepEqual([file?.name, file?.mediaType, file?.size], ["notes.txt", "text/plain", 15]);
  assert.ok(file !== undefined);
  const fetched = await rig.state.fetchFile(file);
  assert.ok("value" in fetched);
  assert.equal(new TextDecoder().decode(fetched.value), "the tide is out");
});

test("a text that starts with a slash is never posted as a message, and a command for the client is acted on and posted nowhere", { timeout }, async (t) => {
  const rig = await startRig(t);
  const thread = await rig.thread("scout", "first");
  await rig.until(listOpen, "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");
  const posted = async (): Promise<(string | null)[]> => (await (await rig.person()).read(thread.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null));

  assert.equal(await rig.state.write("/etc/hosts is wrong"), false, "a name that is no command is refused");
  assert.equal(rig.state.model().notice?.kind, "no-command");
  assert.equal(await rig.state.write("/status now"), false, "and so is a command for the client with something after it");
  assert.equal(rig.state.model().notice?.kind, "takes-nothing");

  assert.equal(await rig.state.write("/status"), true);
  await rig.until((model) => model.status?.about.kind === "agent", "what /status read");
  // The rig's agent serves only its presence, so the answer is that the model can't be read: it is answered, and not posted.
  assert.equal(await rig.state.write("/model"), true, "/model alone is answered by the client");
  await rig.until((model) => model.notice?.kind === "not-shown", "what the client says of the thread's model");

  // In backticks, or after a mention, it is a message.
  assert.equal(await rig.state.write("`/etc/hosts` is wrong"), true);
  assert.equal(await rig.state.write("@scout /stop"), true);
  assert.deepEqual(await posted(), ["first", "`/etc/hosts` is wrong", "@scout /stop"]);
});

test("in a room a command for nobody is posted only with an agent named before it, and none after a name nobody there has", { timeout }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");
  const you = await rig.person();
  const room = await you.createRoom("ops", [scout.id]);
  const [main] = await you.threads(room.id);
  assert.ok(main);
  await rig.until((model) => model.rooms[room.id] !== undefined, "the room");
  rig.state.selectRoom(room.id);
  rig.state.openThread(main.id);
  await rig.until((model) => model.thread?.thread.id === main.id, "the room's thread");

  assert.equal(await rig.state.write("/model local/big-model"), false, "written first, it mentions nobody");
  assert.deepEqual(rig.state.model().notice, { kind: "name-an-agent", command: "model" });
  assert.equal(await rig.state.write("/model"), false, "and alone it is not answered there");
  assert.equal(await rig.state.write("@scuot /stop"), false, "a name nobody in the room has is refused, since it would stop no one");
  assert.deepEqual(rig.state.model().notice, { kind: "no-member", written: "@scuot" });
  assert.equal(await rig.state.write("@scout /model local/big-model"), true);
  assert.deepEqual((await you.read(main.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null)), ["@scout /model local/big-model"]);
});

test("bare /model and /effort are handled locally on external-harness agents, invalid efforts are rejected, and valid commands are posted", { timeout }, async (t) => {
  const fixed = { provider: "claude", id: "claude-opus-5-5", fromHome: true };
  const harness = { kind: "claude" as const, permissions: "auto" as const, cwd: "/home/zach/workshop" };
  const rig = await startRig(t, { serving: { scout: servingHome({ model: fixed, harness }) } });
  const thread = await rig.thread("scout", "first");
  const scout = await rig.member("scout");
  await rig.until((model) => listOpen(model) && model.agents[scout.id]?.harness?.kind === "claude", "scout's list with harness metadata");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");

  assert.equal(await rig.state.write("/model"), true);
  assert.deepEqual(rig.state.model().notice, { kind: "model-fixed", model: fixed });
  assert.equal(await rig.state.write("/effort"), true);
  assert.deepEqual(rig.state.model().notice, { kind: "effort-is", own: null, agent: null, harness: true });
  assert.equal(await rig.state.write("/effort hard"), false, "invalid effort level is rejected");
  assert.equal(rig.state.model().notice?.kind, "invalid-effort");
  assert.equal(await rig.state.write("@scout /effort hard"), false, "invalid effort after mention is rejected");

  assert.equal(await rig.state.write("/effort XHIGH"), true);
  assert.equal(await rig.state.write("/effort default"), true);
  assert.equal(await rig.state.write("/model claude-sonnet-5-5"), true, "/model with an argument is posted for the agent to handle");
  const posted = (await (await rig.person()).read(thread.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null));
  assert.deepEqual(posted, ["first", "/effort XHIGH", "/effort default", "/model claude-sonnet-5-5"]);
});

test("a room you are taken out of while it is open becomes one you read, and a room deleted while it is open closes", { timeout }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");
  const you = await rig.person();
  const room = await you.createRoom("ops", [scout.id]);
  const [main] = await you.threads(room.id);
  assert.ok(main);
  await rig.until((model) => model.rooms[room.id] !== undefined, "the room");
  rig.state.selectRoom(room.id);
  rig.state.openThread(main.id);
  await rig.until((model) => model.thread?.thread.id === main.id, "the room's thread");

  await you.removeMembers(room.id, [you.me.id]);
  await rig.until((model) => model.open.list?.kind === "read-only", "the room to be one you read");
  assert.deepEqual(rig.state.model().open.item?.place, { kind: "read-only", id: room.id });
  assert.equal(rig.state.model().open.item?.thread, main.id, "with its thread still open");

  await you.deleteRoom(room.id);
  await rig.until((model) => model.open.list === undefined && model.open.item === undefined, "the room to close");
});

test("a message that is not sent says why, and the notice goes away by itself", { timeout }, async (t) => {
  const rig = await startRig(t, { noticeMs: 60 });
  const thread = await rig.thread("scout", "first");
  await rig.until(listOpen, "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");

  const sent = await rig.state.send("x".repeat(MAX_MESSAGE_LENGTH + 1));

  assert.equal(sent, false);
  const { notice } = rig.state.model();
  assert.ok(notice?.kind === "not-sent" && "said" in notice.problem, JSON.stringify(notice));
  assert.deepEqual((await (await rig.person()).read(thread.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null)), ["first"]);
  await rig.until((model) => model.notice === undefined, "the notice to go");
});

test("a message to a chat server that stopped answering is not left in limbo, nor posted twice", { timeout }, async (t) => {
  const rig = await startRig(t, { sendMs: 300 });
  const thread = await rig.thread("scout", "first");
  await rig.until((model) => listOpen(model) && model.chat.state === "up", "the chat server");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");
  rig.chat.freeze();

  const sent = await rig.state.send("hello");

  assert.equal(sent, false);
  assert.equal(rig.state.model().notice?.kind, "not-sent");
  // The chat server had the message all along, and takes it when it runs again.
  rig.chat.thaw();
  await rig.until((model) => textsOf(model).length === 2, "the message the chat server had");
  assert.equal(await rig.state.send("hello"), true);
  assert.deepEqual((await (await rig.person()).read(thread.id, null, 10)).map((item) => (item.kind === "message" ? item.text : null)), ["first", "hello"]);
});

test("leaving does not wait for a chat server that has stopped answering", { timeout }, async (t) => {
  const rig = await startRig(t);
  await rig.until((model) => listOpen(model) && model.chat.state === "up", "the chat server");

  rig.chat.freeze();
  stopAfter(t, () => rig.chat.thaw());

  assert.equal(rig.state.farewell(), undefined);
  await within(5000, rig.state.close(), "letting go");
});

test("while chat is away nothing is sent, and once it is back the thread is followed again", { timeout }, async (t) => {
  const rig = await startRig(t);
  const thread = await rig.thread("scout", "first");
  await rig.until(listOpen, "the agent's list");
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");

  await rig.chat.outage();

  await rig.until((model) => model.chat.state === "down", "the loss to be noticed");
  assert.equal(await rig.state.send("into the void"), false);
  assert.equal(rig.state.model().notice?.kind, "not-sent");
  assert.deepEqual(textsOf(rig.state.model()), ["first"], "what was on screen stays");
  await rig.chat.recover();

  await rig.until((model) => model.chat.state === "up", "chat to be back");
  await (await rig.asAgent("scout")).post(thread.id, "back again");
  await rig.until((model) => textsOf(model).length === 2, "the thread to follow what is said");
  assert.equal(await rig.state.send("and now"), true);
});

test("opening another agent's list closes the thread and lets go of what was followed", { timeout }, async (t) => {
  const rig = await startRig(t, { agents: ["scout", "mechanic"] });
  const scout = await rig.member("scout");
  const mechanic = await rig.member("mechanic");
  const thread = await rig.thread("scout", "go");
  await rig.until((model) => agentEntries(model).length === 2, "both agents to be listed");
  rig.state.selectAgent(scout.id);
  rig.state.openThread(thread.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");

  rig.state.selectAgent(scout.id);
  assert.equal(rig.state.model().open.item?.kind, "thread", "opening the list that is open keeps the thread open");
  rig.state.selectAgent(mechanic.id);
  assert.deepEqual(rig.state.model().open, { list: { kind: "agent", id: mechanic.id }, item: undefined });
  assert.equal(rig.state.model().thread, undefined);
  const before = rig.state.model().dms[scout.id]?.threads.find((each) => each.id === thread.id)?.updatedAt ?? 0;
  await (await rig.asAgent("scout")).post(thread.id, "unheard");
  // The person's DMs hear of the message, after which the thread would have too, were it still followed.
  await rig.until((model) => (model.dms[scout.id]?.threads.find((each) => each.id === thread.id)?.updatedAt ?? 0) > before, "the DM to hear of the message");
  assert.equal(rig.state.model().thread, undefined, "the thread is no longer followed");
});

test("leaving names the agent still working and its thread, and nothing when it is idle", { timeout }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");
  const busy = await rig.thread("scout", "go");
  const other = await rig.thread("scout", "something else");
  await rig.until(listOpen, "the agent's list");
  rig.state.openThread(other.id);
  await rig.until((model) => textsOf(model).length === 1, "the thread's view");

  assert.equal(rig.state.farewell(), undefined);
  const working = await rig.asAgent("scout");
  await working.setWorking(busy.id, true);

  await rig.until((model) => model.dms[scout.id]?.threads.some((thread) => thread.id === busy.id && thread.working.length === 1) === true, "the work to be listed");
  assert.deepEqual(rig.state.farewell(), { agent: "scout", thread: busy.id });
  await working.setWorking(other.id, true);
  await rig.until((model) => model.thread?.thread.working.length === 1, "the open thread to show the work");
  assert.deepEqual(rig.state.farewell(), { agent: "scout", thread: other.id }, "the thread on screen first");
});

test("with no gateway running it says so, and picks everything up once the programs are there", { timeout }, async (t) => {
  const rig = await startRig(t, { noGateway: true });

  const model = await rig.until((each) => each.gateway.state === "down" && each.gateway.why.kind === "not-running", "the gateway to be missing");

  assert.deepEqual(model.open, { list: undefined, item: undefined });
  assert.deepEqual(agentEntries(model), []);
  await startTestGateway(t);
  await linkTestAgent(t, "scout");
  await rig.until((each) => each.gateway.state === "up", "the gateway");
  await rig.until((each) => each.chat.state === "up", "the chat server to link and be reached");
  await rig.until(listOpen, "the agent to be listed and its list opened");
});

test("a hit among its thread's newest messages opens the thread at it, which is read as the person looks at it", { timeout }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");
  const thread = await rig.thread("scout", "where are the 2019 photo exports");
  await (await rig.asAgent("scout")).post(thread.id, "in the vault");
  await rig.until((model) => model.dms[scout.id]?.unread[thread.id] === 1, "scout's answer, new to the person");

  rig.state.search('"photo exports"');
  const [hit] = (await rig.until((model) => (model.search?.hits?.length ?? 0) > 0, "what the search found")).search?.hits ?? [];
  assert.ok(hit !== undefined);
  rig.state.openHit(hit);
  rig.state.look(true);
  const read = await rig.until((model) => model.dms[scout.id]?.unread[thread.id] === 0, "the thread read");
  assert.equal(read.open.item?.at?.message, hit.message.id, "still open at the hit");
});

test("what the person sends in a thread opened at an older hit shows after the thread's newest messages", { timeout: 60_000 }, async (t) => {
  const rig = await startRig(t);
  const scout = await rig.member("scout");
  const asScout = await rig.asAgent("scout");
  const thread = await rig.thread("scout", "where are the 2019 photo exports");
  for (let line = 0; line < 205; line += 1) await asScout.post(thread.id, `line ${String(line)}`);
  await rig.until((model) => model.dms[scout.id]?.unread[thread.id] === 205, "what scout wrote");

  rig.state.search('"photo exports"');
  const [hit] = (await rig.until((model) => (model.search?.hits?.length ?? 0) > 0, "what the search found")).search?.hits ?? [];
  assert.ok(hit !== undefined);
  rig.state.openHit(hit);
  await rig.until((model) => model.thread?.around === true, "the messages around the hit");

  assert.equal(await rig.state.write("found them"), true);
  const sent = await rig.until((model) => textsOf(model).at(-1) === "found them", "what was sent, after the newest messages");
  assert.deepEqual([sent.thread?.around, sent.open.item?.at, textsOf(sent).at(-2)], [false, undefined, "line 204"]);
});

test("the person mutes a thread of a channel they only read", { timeout }, async (t) => {
  const rig = await startRig(t, { agents: ["scout", "mechanic"] });
  const asScout = await rig.asAgent("scout");
  const between = await asScout.openDm((await rig.member("mechanic")).id);
  const thread = await asScout.createThread(between.id, null);
  await asScout.post(thread.id, "the backup finished");
  await rig.until((model) => model.readOnly[between.id]?.threads.some((each) => each.id === thread.id) === true, "the agents' DM, which the person only reads");

  rig.state.selectReadOnly(between.id);
  rig.state.openThread(thread.id);
  await rig.state.mute(true);
  await rig.until((model) => mutedIn(model, thread.id), "the thread muted");
});
