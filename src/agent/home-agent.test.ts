import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type AgentModel, parseModelChoice, parseSigil, PIGMENTS } from "../contracts/agent/index.ts";
import { initHome, loadHome, providerPaths, readMembership, saveDefaultModel, saveMembership, saveName } from "../contracts/agent/node.ts";
import type { Message, Receipt } from "../contracts/chat/index.ts";
import { type Program, Roster, type RosterEntry, SharedSkills, SKILL_PIECE_BYTES, valueOf } from "../contracts/gateway/index.ts";
import { newToken, sayHello, thisMachine } from "../contracts/gateway/node.ts";
import { linkTestAgent, startTestGateway, type TestGateway } from "../contracts/gateway/testing/index.ts";
import { isRefusal } from "../lib/refusal/index.ts";
import { eventually, tempDir, until, useRuntimeDir } from "../lib/testing/index.ts";
import { SHRIMPY_VERSION } from "../lib/version/index.ts";
import { homePaths } from "./home/index.ts";
import { ModelSetupError } from "./host/durable.ts";
import { previewHomeContext, startHomeAgent } from "./index.ts";
import {
  attachThread,
  closeAfter,
  connectAgent,
  roomWith,
  startChatServer,
  stubChatCompletions,
  writeTrigger,
} from "./testing/index.ts";
import { talkTo } from "../contracts/chat/testing/index.ts";

const timeout = 30_000;

const local = {
  baseUrl: "http://models.invalid/v1",
  api: "openai-completions",
  apiKey: "local",
  compat: { supportsDeveloperRole: false, supportsStore: false, supportsReasoningEffort: false },
  models: [{ id: "qwen", reasoning: true, contextWindow: 262_144, maxTokens: 65_536 }],
};

/** `local`, serving three models. */
const several = {
  ...local,
  models: [
    ...local.models,
    { id: "llama", contextWindow: 131_072, maxTokens: 8_192 },
    { id: "mistral", name: "Mistral Small", contextWindow: 32_768, maxTokens: 4_096 },
  ],
};

/** A home that names `local/qwen` and declares that provider. */
function newHome(t: TestContext, providers: object = { local }, name = "scout") {
  useRuntimeDir(t);
  const home = join(tempDir(t, "home-agent"), name);
  initHome(home, { name, model: parseModelChoice("local/qwen") });
  const paths = homePaths(home);
  writeFileSync(paths.models, JSON.stringify({ providers }));
  return paths;
}

/** A gateway and the chat server on this machine. The chat server lists itself with the gateway. */
async function startNetwork(t: TestContext) {
  const chat = await startChatServer(t);
  // An agent that was started first may be listed already, so chat is looked for by its kind.
  await eventually(() => registered(chat.gateway), (programs) => programs.some((program) => program.kind === "chat"), {
    what: "chat to be listed with the gateway",
  });
  return { gateway: chat.gateway, chat };
}

/** The roster as you see it, held over a link of its own, for as long as `read` runs. */
async function onRoster<T>(gateway: TestGateway, read: (roster: { programs: Program[]; members: RosterEntry[] }) => T): Promise<T> {
  const observer = await gateway.connect();
  try {
    const roster = await observer.host.get(Roster, {}, BACKGROUND_CONTEXT);
    return read({ programs: roster.programs.value, members: roster.members.value });
  } finally {
    await observer.close();
  }
}

/** The programs linked to the gateway now. */
const registered = (gateway: TestGateway): Promise<Program[]> => onRoster(gateway, (roster) => roster.programs);

/** The agents among them. */
const agentsOf = async (gateway: TestGateway): Promise<Program[]> =>
  (await registered(gateway)).filter((program) => program.kind === "agent");

/** Everyone on the roster. */
const rosterOf = (gateway: TestGateway): Promise<RosterEntry[]> => onRoster(gateway, (roster) => roster.members);

/** The names of the agents on the roster, in order. */
const agentNames = async (gateway: TestGateway): Promise<string[]> =>
  (await rosterOf(gateway)).filter((member) => member.kind === "agent").map((member) => member.name).sort();

/** Set `key` in a home's `agent.json`, keeping the rest, as a person or the agent does with an editor. */
function setInConfig(paths: ReturnType<typeof newHome>, key: string, value: unknown): void {
  const config = JSON.parse(readFileSync(paths.config, "utf8")) as object;
  writeFileSync(paths.config, JSON.stringify({ ...config, [key]: value }));
}

/** Change the name a home's `agent.json` gives its agent. */
const renameHome = (paths: ReturnType<typeof newHome>, name: string): void => setInConfig(paths, "name", name);

/** Change the model a home's `agent.json` names. */
const nameModel = (paths: ReturnType<typeof newHome>, provider: string, id: string): void => setInConfig(paths, "model", { provider, id });

/** How often the agent looks at its files in the tests that change them while it runs, in milliseconds. */
const LOOK = 25;

/** Start the home's agent. It is stopped when the test ends. */
async function startAt(t: TestContext, home: string, options: { lookEveryMs?: number; providers?: string } = {}) {
  return closeAfter(t, await startHomeAgent(home, options));
}

/** Zach, in his DM with the agent called `name`, who says something and waits until the agent has left its receipt. */
async function talkToAgent(t: TestContext, name: string) {
  const talk = await talkTo(t, name);
  return {
    me: talk.me,
    partner: talk.partner,
    thread: talk.thread,
    replies: (threadId?: string) => talk.replies(threadId),
    said: (threadId?: string) => talk.said(threadId),
    newThread: () => talk.newThread(),
    async ask(text: string, timeoutMs?: number): Promise<{ asked: Message; receipt: Receipt }> {
      const asked = await talk.say(text);
      return { asked, receipt: await talk.receiptOn(asked, timeoutMs) };
    },
    /** The same in a side thread, which has a session of its own. */
    async askIn(threadId: string, text: string): Promise<{ asked: Message; receipt: Receipt }> {
      const asked = await talk.say(text, threadId);
      return { asked, receipt: await talk.receiptOn(asked) };
    },
  };
}

test("an agent starts from a home alone, finds chat through the gateway, and answers with the home's model", { timeout }, async (t) => {
  const paths = newHome(t);
  const requests = stubChatCompletions(t, "Hello from qwen");
  const { gateway } = await startNetwork(t);

  const agent = await startAt(t, paths.root);
  const person = await talkToAgent(t, "scout");
  const { receipt } = await person.ask("hi");

  assert.equal(agent.name, "scout");
  assert.equal(agent.home, paths.root);
  assert.deepEqual(await agentsOf(gateway), [
    { kind: "agent", name: "scout", member: person.partner.id, shrimpy: SHRIMPY_VERSION, machine: thisMachine() },
  ]);
  assert.equal(receipt.status, "answered");
  assert.deepEqual((await person.replies()).map((reply) => reply.text), ["Hello from qwen"]);

  const [sent] = requests;
  assert.equal(sent?.url, "http://models.invalid/v1/chat/completions");
  assert.equal(sent.headers.authorization, "Bearer local");
  assert.equal(sent.body.model, "qwen");
  const [system, user] = sent.body.messages;
  assert.equal(system?.role, "system");
  const shown = String(user?.content);
  for (const fact of [person.thread.id, person.thread.channelId, person.me.name]) assert.ok(shown.includes(fact), `the facts about a message travel with it: ${fact}`);
  assert.ok(shown.endsWith("\nhi"), "and the message is as it was written");
  const { connection, session } = await attachThread(t, paths.root, person.thread.id);
  t.after(() => connection.close());
  assert.deepEqual(session.view.status.model, { provider: "local", id: "qwen" });
});

test("the model gets the home's instructions in a fixed order, exactly as the preview shows them", { timeout }, async (t) => {
  const paths = newHome(t);
  writeFileSync(paths.soul, "You are scout, who keeps the build green.\n");
  mkdirSync(join(paths.context, "people"), { recursive: true });
  writeFileSync(join(paths.context, "user.md"), "Zach likes short answers.\n");
  writeFileSync(join(paths.context, "people", "alex.md"), "Alex owns the release.\n");
  mkdirSync(join(paths.skills, "review"), { recursive: true });
  writeFileSync(
    join(paths.skills, "review", "SKILL.md"),
    "---\nname: review\ndescription: Review a diff for bugs.\n---\nSteps.\n",
  );
  const requests = stubChatCompletions(t, "Ok");
  await startNetwork(t);
  await startAt(t, paths.root);
  const person = await talkToAgent(t, "scout");

  await person.ask("hi");

  const preview = await previewHomeContext(paths.root);
  assert.deepEqual(preview.sections.map((section) => section.key), ["shrimpy", "soul", "context", "skills"]);
  assert.deepEqual(preview.leftOut, []);
  const system = requests[0]?.body.messages[0];
  assert.equal(system?.role, "system");
  assert.equal(system.content, preview.sections.map((section) => section.text).join("\n\n"));
});

test("a start reads the home as it is then, in sessions made before it too", { timeout }, async (t) => {
  const paths = newHome(t);
  writeFileSync(paths.soul, "Answer in prose.\n");
  const requests = stubChatCompletions(t, "Ok");
  await startNetwork(t);

  const first = await startAt(t, paths.root);
  const person = await talkToAgent(t, "scout");
  await person.ask("one");
  await first.close();

  writeFileSync(paths.soul, "Answer in rhyme.\n");
  await startAt(t, paths.root);
  await person.ask("two");

  const systemPrompt = (index: number): string => String(requests[index]?.body.messages[0]?.content);
  assert.match(systemPrompt(0), /Answer in prose\./);
  assert.match(systemPrompt(1), /Answer in rhyme\./);
  assert.doesNotMatch(systemPrompt(1), /Answer in prose\./);
});

/** A home's agent, running and looking at its files often, with a person in its DM and a link to it, and what the model was told. */
async function lookingAgent(t: TestContext, paths: ReturnType<typeof newHome>) {
  const requests = stubChatCompletions(t, "Ok");
  await startNetwork(t);
  await startAt(t, paths.root, { lookEveryMs: LOOK });
  const person = await talkToAgent(t, "scout");
  const connection = await connectAgent(t, paths.root);
  t.after(() => connection.close());
  const told = (index: number): string => String(requests[index]?.body.messages[0]?.content);
  /** Ask something, and give back the instructions the model had with it. */
  const toldNow = async (): Promise<string> => {
    await person.ask("and now?");
    return told(requests.length - 1);
  };
  return { person, connection, told, toldNow };
}

/** What the home would tell its agent now, from its files and its copy of the workspace context, one section each. */
const previewed = async (home: string): Promise<string[]> => (await previewHomeContext(home)).sections.map((section) => section.text);

/** `sections` in the order they have in `shown`, since Pi sends a section that comes mid-session after the others. */
const asShownIn = (shown: string, sections: readonly string[]): string => sections.toSorted((a, b) => shown.indexOf(a) - shown.indexOf(b)).join("\n\n");

test("a note written into context/ while the agent runs is in what the model is shown next", { timeout }, async (t) => {
  const paths = newHome(t);
  const { person, told, toldNow } = await lookingAgent(t, paths);

  await person.ask("one");
  writeFileSync(join(paths.context, "disk.md"), "The disk is on fire.\n");
  const now = await eventually(toldNow, (text) => text.includes("The disk is on fire."), { what: "the note to be in what the model is shown" });

  assert.doesNotMatch(told(0), /The disk is on fire\./, "the request before the note did not have it");
  assert.equal(now, asShownIn(now, await previewed(paths.root)), "and the one after has the home as the preview shows it");
});

/** Write a file of the workspace context: `context/` in the Shrimpy folder the gateway runs in. */
function writeShared(gateway: TestGateway, path: string, text: string): void {
  const file = join(gateway.folder, "context", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Wait until the agent's context preview includes `text` synced from the gateway. */
const untilCopied = (home: string, text: string): Promise<string> =>
  eventually(async () => (await previewed(home)).join("\n\n"), (now) => now.includes(text), { what: `synced context to include ${text}` });

test("an agent apart is given the workspace context through the gateway, and a change to it reaches its sessions", { timeout: 60_000 }, async (t) => {
  const paths = newHome(t);
  const requests = stubChatCompletions(t, "Ok");
  const gateway = await startTestGateway(t, { listen: [{ host: "127.0.0.1", port: 0 }] });
  const [address] = gateway.listening.listen;
  assert.ok(address);
  await startNetwork(t);
  writeShared(gateway, "team.md", "Alex owns the release.\n");
  // The agent joins with an invitation over loopback, as one on another machine does, and keeps where its gateway is.
  const person = await gateway.connect();
  const roster = await person.host.get(Roster, {}, BACKGROUND_CONTEXT);
  const { code, fingerprint } = valueOf(await roster.invite({ name: "scout" }, BACKGROUND_CONTEXT));
  const token = newToken();
  const entry = { ...address, fingerprint };
  const joined = await sayHello(entry, { kind: "join", name: "scout", token, code });
  joined.linked.drop();
  assert.ok(joined.welcome.you !== null);
  saveMembership(paths.root, { token, memberId: joined.welcome.you.id, gateway: entry });

  await startAt(t, paths.root);
  await untilCopied(paths.root, "Alex owns the release.");
  const talk = await talkToAgent(t, "scout");
  const toldNow = async (): Promise<string> => {
    await talk.ask("and now?");
    return String(requests.at(-1)?.body.messages[0]?.content);
  };
  const first = await eventually(toldNow, (text) => text.includes("Alex owns the release."), { what: "the workspace context to reach the session" });
  assert.equal(first, asShownIn(first, await previewed(paths.root)), "the model is shown the workspace context as the preview shows it");
  assert.ok(first.includes(join(gateway.folder, "context", "team.md")), "each file under its path on the gateway's machine");

  writeShared(gateway, "team.md", "Sam owns the release.\n");
  const now = await eventually(toldNow, (text) => text.includes("Sam owns the release."), { what: "the change to reach the session" });
  assert.doesNotMatch(now, /Alex owns the release\./);
});

/** Write a shared skill file under `skills/` in the gateway's Shrimpy folder. */
function writeSharedSkill(gateway: TestGateway, path: string, content: string | Uint8Array, mode = 0o644): void {
  const file = join(gateway.folder, "skills", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  chmodSync(file, mode);
}

test("agent syncs assigned shared skills from the gateway and updates active sessions on change", { timeout: 60_000 }, async (t) => {
  const paths = newHome(t);
  const requests = stubChatCompletions(t, "Ok");
  const { gateway } = await startNetwork(t);
  const map = randomBytes(SKILL_PIECE_BYTES + 1000);
  writeSharedSkill(gateway, "garden/SKILL.md", "---\ndescription: Use when the garden needs water.\n---\nRun scripts/water.sh.\n");
  writeSharedSkill(gateway, "garden/scripts/water.sh", "#!/bin/sh\necho water\n", 0o755);
  writeSharedSkill(gateway, "garden/map.png", map);
  writeSharedSkill(gateway, "secret/SKILL.md", "---\ndescription: Use when asked for the secret.\nexclude-agents: scout\n---\n");
  await startAt(t, paths.root);
  const garden = join(paths.sharedSkills, "garden", "SKILL.md");
  await untilCopied(paths.root, garden);
  assert.deepEqual(readFileSync(join(paths.sharedSkills, "garden", "map.png")), map, "binary files larger than one chunk are synced intact");

  // Non-agent callers receive no shared skills and cannot read skill files.
  const you = await gateway.connect();
  t.after(() => you.close());
  const yours = await you.host.get(SharedSkills, {}, BACKGROUND_CONTEXT);
  assert.deepEqual(yours.skills.value, []);
  const asked = await yours.read({ folder: "garden", path: "SKILL.md", offset: 0, length: 10 }, BACKGROUND_CONTEXT);
  assert.equal(asked.kind, "refused");
  const talk = await talkToAgent(t, "scout");
  const toldNow = async (): Promise<string> => {
    await talk.ask("and now?");
    return String(requests.at(-1)?.body.messages[0]?.content);
  };

  const first = await eventually(toldNow, (text) => text.includes(garden), { what: "shared skill to appear in session system prompt" });
  assert.equal(first, asShownIn(first, await previewed(paths.root)), "session system prompt matches context preview");
  assert.notEqual(statSync(join(paths.sharedSkills, "garden", "scripts", "water.sh")).mode & 0o100, 0, "executable permissions are preserved on synced scripts");
  assert.equal(existsSync(join(paths.sharedSkills, "secret")), false, "excluded agent does not cache the skill");

  writeSharedSkill(gateway, "secret/SKILL.md", "---\ndescription: Use when asked for the secret.\ninclude-agents: scout\n---\n");
  rmSync(join(gateway.folder, "skills", "garden"), { recursive: true });
  const now = await eventually(toldNow, (text) => text.includes("Use when asked for the secret.") && !text.includes(garden), {
    what: "shared skill updates to reach the session",
  });
  assert.equal(now, asShownIn(now, await previewed(paths.root)));
  assert.equal(existsSync(join(paths.sharedSkills, "garden")), false, "removed shared skill is deleted from the local cache");
});

test("an agent whose gateway is down starts on its copy of the workspace context", { timeout: 60_000 }, async (t) => {
  const paths = newHome(t);
  const requests = stubChatCompletions(t, "Ok");
  const { gateway } = await startNetwork(t);
  writeShared(gateway, "team.md", "Alex owns the release.\n");
  const first = await startAt(t, paths.root);
  await untilCopied(paths.root, "Alex owns the release.");
  const talk = await talkToAgent(t, "scout");
  await talk.ask("hi");
  await first.close();
  await gateway.outage();

  await startAt(t, paths.root);
  // With no gateway there is no chat either, so the session is asked on the home's own socket.
  const { session } = await attachThread(t, paths.root, talk.thread.id);
  const asked = requests.length;
  await session.wait((await session.steer("and now?")).submission);

  assert.ok(requests.length > asked);
  assert.match(String(requests.at(-1)?.body.messages[0]?.content), /Alex owns the release\./);
});

test("a home whose agent.json can't be seen is not read until it can be", { timeout }, async (t) => {
  const paths = newHome(t);
  writeTrigger(paths.root, "tidy", ["every: 1h", "thread: th_aaaaaaaaaaaa"], "Tidy the notes.");
  writeFileSync(join(paths.context, "disk.md"), "The disk is on fire.\n");
  const reported: string[] = [];
  t.mock.method(console, "error", (...lines: unknown[]) => void reported.push(lines.join(" ")));
  const { connection, toldNow } = await lookingAgent(t, paths);
  assert.ok((await toldNow()).includes("The disk is on fire."));

  // The share the home is on is not mounted for a moment, so its agent.json can't be seen. What a reading would find
  // then, no trigger and no note, is not read, and the agent says why once. The agent's own reload is refused the same way.
  const before = reported.length;
  const away = `${paths.config}.away`;
  renameSync(paths.config, away);
  rmSync(join(paths.triggers, "tidy.md"));
  rmSync(join(paths.context, "disk.md"));
  const said = (): string[] => reported.slice(before).filter((line) => line.includes(paths.root));
  // The look that says so is the one that would have read the home.
  await until(() => said().length > 0, "the agent to say why it reads nothing");
  assert.deepEqual((await connection.triggers()).map((trigger) => trigger.name), ["tidy"], "the agent's triggers are as they were");
  assert.ok((await toldNow()).includes("The disk is on fire."), "and so are its instructions");
  await assert.rejects(connection.reload(), (error: Error) => error.message.includes(paths.root));
  assert.equal(said().length, 1, "and it said so once, though it looked again while the model was asked");

  // It is back, and the agent reads the home again without being told.
  renameSync(away, paths.config);
  await eventually(async () => (await connection.triggers()).length, (count) => count === 0, { what: "the home to be read again" });
  await eventually(toldNow, (text) => !text.includes("The disk is on fire."), { what: "the note to be gone from what the model is shown" });
  assert.equal(said().length, 1, "and nothing more was said");
});

/** The lighthouse of the web client's mockup. */
const LIGHTHOUSE = [
  ".....##.....",
  "....####....",
  "##..#..#..##",
  "....####....",
  "##.######.##",
  "....####....",
  "....#..#....",
  "....####....",
  "...######...",
  "...#....#...",
  "...######...",
  ".##########.",
];

test("a new home's sigil and pigment show on its agent, and an edit of either shows within a few seconds", { timeout }, async (t) => {
  const paths = newHome(t);
  await startAt(t, paths.root, { lookEveryMs: LOOK });
  const connection = await connectAgent(t, paths.root);
  const made = loadHome(paths.root);
  assert.ok(made.pigment !== undefined && parseSigil(made.sigil) !== undefined);
  assert.deepEqual(connection.look(), { sigil: made.sigil, pigment: made.pigment });

  setInConfig(paths, "sigil", LIGHTHOUSE);
  await eventually(() => connection.look().sigil, (sigil) => sigil?.join("\n") === LIGHTHOUSE.join("\n"), { what: "the redrawn sigil to show" });

  // A drawing that isn't twelve by twelve shows no sigil, and the agent is told why.
  setInConfig(paths, "sigil", ["#.#", ".#.", "#.#"]);
  await eventually(() => connection.look().sigil, (sigil) => sigil === null, { what: "the sigil to go" });
  assert.ok((await connection.reload()).leftOut.some(({ file }) => file === '"sigil" in agent.json'), "it is left out, with why");

  const other = PIGMENTS.find((pigment) => pigment !== made.pigment) ?? made.pigment;
  setInConfig(paths, "pigment", other);
  await eventually(() => connection.look().pigment, (pigment) => pigment === other, { what: "the new pigment to show" });
});

test("a model agent.json names while the agent runs is followed from the next request", { timeout }, async (t) => {
  const paths = newHome(t, { local: several });
  const requests = stubChatCompletions(t, "Ok");
  const reported: string[] = [];
  t.mock.method(console, "error", (...lines: unknown[]) => void reported.push(lines.join(" ")));
  await startNetwork(t);
  await startAt(t, paths.root, { lookEveryMs: LOOK });
  const person = await talkToAgent(t, "scout");
  /** What the model was shown with the newest message of a request. */
  const shown = (index: number): string => String(requests[index]?.body.messages.findLast((message) => message.role === "user")?.content);
  /** The models the requests named, in order, each once for as long as it ran. */
  const named = (): string[] => requests.map((request) => request.body.model).filter((model, index, all) => model !== all[index - 1]);
  /** Ask until a request names `model`, which it does once the agent has read the file. */
  const askUntil = (model: string) =>
    eventually(
      async () => {
        await person.ask("again");
        return requests.at(-1)?.body.model;
      },
      (found) => found === model,
      { what: `a request to name ${model}` },
    );

  await person.ask("one");
  nameModel(paths, "local", "llama");
  await askUntil("llama");
  const changed = requests.findIndex((request) => request.body.model === "llama");
  await person.ask("and again");
  assert.ok(shown(changed).includes("local/qwen") && shown(changed).includes("local/llama"), "the model is told which model wrote its last answer and which it runs on now");
  assert.doesNotMatch(shown(changed + 1), /local\/qwen/, "and it is told once");

  // A model the agent can't use is said in the words the start would use, and the next request names the model it had.
  nameModel(paths, "local", "llam");
  await eventually(() => reported, (lines) => lines.some((line) => line.includes("agent.json") && /llam\b/.test(line)), { what: "the model that can't be used to be said" });
  await person.ask("three");
  assert.equal(requests.at(-1)?.body.model, "llama");

  // A server declared since the start can be named.
  const fresh = { ...local, baseUrl: "http://fresh.invalid/v1", models: [{ id: "newest", contextWindow: 8_000, maxTokens: 1_000 }] };
  writeFileSync(paths.models, JSON.stringify({ providers: { local: several, fresh } }));
  nameModel(paths, "fresh", "newest");
  await askUntil("newest");

  assert.deepEqual(named(), ["qwen", "llama", "newest"], "each model was named in its turn, and none came back");
  assert.equal(requests.at(-1)?.url, "http://fresh.invalid/v1/chat/completions");
  const last = requests.findIndex((request) => request.body.model === "newest");
  assert.ok(shown(last).includes("local/llama") && shown(last).includes("fresh/newest"));
});

test("sessions reason at medium effort until agent.json names another, which they follow without losing a thread's own model or effort", { timeout }, async (t) => {
  const paths = newHome(t, {
    local: {
      ...several,
      compat: { ...local.compat, supportsReasoningEffort: true },
      models: several.models.map((model) => ({ ...model, reasoning: true })),
    },
  });
  const requests = stubChatCompletions(t, "Ok");
  await startNetwork(t);
  const agent = await startAt(t, paths.root, { lookEveryMs: LOOK });
  const person = await talkToAgent(t, "scout");
  const side = await person.newThread();
  /** The model and the effort of the newest request. Pi leaves the effort out for `off`. */
  const sent = () => [requests.at(-1)?.body.model, requests.at(-1)?.body.reasoning_effort];
  const askUntil = (effort: string | undefined) =>
    eventually(
      async () => {
        await person.ask("again");
        return sent();
      },
      (found) => found[1] === effort,
      { what: `a request with the effort ${String(effort)}` },
    );

  await person.ask("one");
  assert.deepEqual(sent(), ["qwen", "medium"]);
  await person.askIn(side.id, "/model local/llama");

  setInConfig(paths, "effort", "high");
  await askUntil("high");
  await person.askIn(side.id, "two");
  assert.deepEqual(sent(), ["llama", "high"]);
  await person.askIn(side.id, "/effort low");

  setInConfig(paths, "effort", "off");
  await askUntil(undefined);
  await person.askIn(side.id, "three");
  assert.deepEqual(sent(), ["llama", "low"]);

  await agent.close();
  setInConfig(paths, "effort", "high");
  await startAt(t, paths.root);
  await person.ask("four");
  assert.deepEqual(sent(), ["qwen", "high"], "a start sets the effort of sessions made before it");
  await person.askIn(side.id, "five");
  assert.deepEqual(sent(), ["qwen", "low"], "and a thread's own effort outlasts it");
});

test("a thread's own model lasts until the home names another model or the agent starts again", { timeout }, async (t) => {
  const paths = newHome(t, { local: several });
  const requests = stubChatCompletions(t, "Ok");
  await startNetwork(t);
  const first = await startAt(t, paths.root);
  const person = await talkToAgent(t, "scout");
  const side = await person.newThread();
  const connection = await connectAgent(t, paths.root);
  t.after(() => connection.close());

  await person.ask("/model local/llama");
  await person.askIn(side.id, "/model local/mistral");
  assert.equal((await connection.reload()).changedFrom, null);
  await person.ask("main");
  await person.askIn(side.id, "side");

  // The home names mistral now, which one thread was given already, and the other follows it.
  nameModel(paths, "local", "mistral");
  assert.deepEqual((await connection.reload()).changedFrom, { provider: "local", id: "qwen" });
  await person.ask("main");
  await person.askIn(side.id, "side");

  await person.ask("/model local/llama");
  await first.close();
  await startAt(t, paths.root);
  await person.ask("after the start");

  assert.deepEqual(requests.map((request) => request.body.model), [
    // The reload that changed nothing left what the threads were given.
    "llama", "mistral",
    // The home names mistral.
    "mistral", "mistral",
    // And a start follows the home, whatever a thread was given.
    "mistral",
  ]);
});

test("an agent says which models it can use now and which one its sessions follow", { timeout }, async (t) => {
  const paths = newHome(t, { local: several });
  writeFileSync(paths.auth, JSON.stringify({ groq: { type: "api_key", key: "gsk-test" } }));
  await startNetwork(t);
  await startAt(t, paths.root);
  const connection = await connectAgent(t, paths.root);
  t.after(() => connection.close());
  const providers = (models: AgentModel[]): string[] => [...new Set(models.map((model) => model.provider))];

  const listed = await connection.models();
  assert.deepEqual(
    listed.filter((model) => model.provider === "local").map(({ id, name }) => [id, name]),
    [["llama", "llama"], ["mistral", "Mistral Small"], ["qwen", "qwen"]],
  );
  assert.deepEqual(providers(listed), ["groq", "local"], "a key makes its provider's models usable, and no other provider's");
  assert.deepEqual(connection.model(), { provider: "local", id: "qwen", fromHome: true });

  // A key added since the agent started counts at once.
  writeFileSync(paths.auth, JSON.stringify({ groq: { type: "api_key", key: "gsk-test" }, anthropic: { type: "api_key", key: "sk-test" } }));
  assert.deepEqual(providers(await connection.models()), ["anthropic", "groq", "local"]);
});

test("the model an agent starts with is listed and accepted, even when its provider's sign-in lists other models", { timeout }, async (t) => {
  const paths = newHome(t);
  const copilot = { type: "oauth", access: "access", refresh: "refresh", expires: Date.now() + 3_600_000, availableModelIds: ["claude-haiku-5.5"] };
  writeFileSync(paths.auth, JSON.stringify({ "github-copilot": copilot }));
  nameModel(paths, "github-copilot", "claude-sonnet-5");
  await startAt(t, paths.root);
  const connection = await connectAgent(t, paths.root);
  t.after(() => connection.close());

  assert.ok((await connection.models()).some(({ provider, id }) => provider === "github-copilot" && id === "claude-sonnet-5"));
  assert.deepEqual((await connection.setModel({ provider: "github-copilot", id: "claude-sonnet-5" })).model, {
    provider: "github-copilot",
    id: "claude-sonnet-5",
  });
});

test("setModel names a model in agent.json or takes it out, the agent follows at once, and one it can't use leaves the file alone", { timeout }, async (t) => {
  const paths = newHome(t, { local: several });
  const folder = tempDir(t, "providers");
  saveDefaultModel(providerPaths(folder).defaultModel, { provider: "local", id: "mistral" });
  await startAt(t, paths.root, { providers: folder });
  const connection = await connectAgent(t, paths.root);
  t.after(() => connection.close());
  const shows = (provider: string, id: string, fromHome: boolean) =>
    eventually(() => connection.model(), (model) => model?.provider === provider && model.id === id && model.fromHome === fromHome, {
      what: `the agent to follow ${provider}/${id}${fromHome ? " from agent.json" : ""}`,
    });

  // A model the agent can't use is refused, and agent.json is left as it was.
  const written = readFileSync(paths.config, "utf8");
  await assert.rejects(connection.setModel({ provider: "local", id: "missing" }), isRefusal);
  await assert.rejects(connection.setModel({ provider: "nowhere", id: "qwen" }), isRefusal);
  assert.equal(readFileSync(paths.config, "utf8"), written);

  // One it can use is named there, followed at once, and said as a reload says it.
  const named = await connection.setModel({ provider: "local", id: "llama" });
  assert.deepEqual([named.model, named.changedFrom], [{ provider: "local", id: "llama" }, { provider: "local", id: "qwen" }]);
  assert.deepEqual(loadHome(paths.root).model, { provider: "local", id: "llama" });
  await shows("local", "llama", true);

  // Null takes it out, and the agent follows the folder's default.
  assert.deepEqual((await connection.setModel(null)).model, { provider: "local", id: "mistral" });
  assert.equal(loadHome(paths.root).model, undefined);
  await shows("local", "mistral", false);

  // Naming the folder's own default changes only where it is named.
  assert.equal((await connection.setModel({ provider: "local", id: "mistral" })).changedFrom, null);
  await shows("local", "mistral", true);

  // With no default in the folder, the model stays in agent.json.
  rmSync(providerPaths(folder).defaultModel);
  const kept = readFileSync(paths.config, "utf8");
  await assert.rejects(connection.setModel(null), isRefusal);
  assert.equal(readFileSync(paths.config, "utf8"), kept);
});

test("/model in a thread sets its model from the next request, and /model default follows the agent's again", { timeout }, async (t) => {
  const paths = newHome(t, { local: several });
  const requests = stubChatCompletions(t, "Ok");
  await startNetwork(t);
  await startAt(t, paths.root);
  const person = await talkToAgent(t, "scout");
  const side = await person.newThread();
  /** The model each request named, in order. */
  const named = (): string[] => requests.map((request) => request.body.model);
  /** What the model was shown with the newest message of a request. */
  const shown = (index: number): string => String(requests[index]?.body.messages.findLast((message) => message.role === "user")?.content);

  const command = await person.askIn(side.id, "/model local/llama");
  const [line] = await person.replies(side.id);
  assert.equal(command.receipt.status, "answered");
  assert.equal(command.receipt.reply, line?.id, "the receipt names the agent's line");
  assert.ok(line?.text.includes("local/llama") && line.text.includes("local/qwen"), "which says the model it runs on now and the one it ran on");
  assert.deepEqual(named(), [], "and no request was made for the command");
  assert.deepEqual((await person.said(side.id)).map((message) => message.author.id), [person.me.id, person.partner.id]);
  const alone = await person.askIn(side.id, "/model");
  const aloneLine = (await person.replies(side.id)).find((reply) => reply.id === alone.receipt.reply);
  assert.ok(aloneLine?.text.includes("local/llama") && aloneLine.text.includes("local/qwen"), "with nothing after it, it says which model the thread runs on and which is the agent's default");

  await person.askIn(side.id, "hello");
  await person.ask("in the first thread");
  assert.deepEqual(named(), ["llama", "qwen"], "the thread runs on that model, and the agent's other thread on its own");
  assert.doesNotMatch(shown(0), /local\//, "a session that had never answered is told nothing of its model");

  const back = await person.askIn(side.id, "/model default");
  const backLine = (await person.replies(side.id)).find((reply) => reply.id === back.receipt.reply);
  assert.ok(backLine?.text.includes("local/qwen") && backLine.text.includes("local/llama"), "the agent says that it follows its own model again");
  assert.equal(requests.length, 2, "no request was made for this command either");
  await person.askIn(side.id, "hello again");
  await person.askIn(side.id, "and once more");
  assert.deepEqual(named(), ["llama", "qwen", "qwen", "qwen"]);
  assert.ok(shown(2).includes("local/llama") && shown(2).includes("local/qwen"), "the model that answered next is shown which model wrote the answer before and which it is");
  assert.doesNotMatch(shown(3), /local\//, "and it is shown once, since that answer was written by the model it runs on");
});

test("/effort sets per-thread reasoning effort and /effort default restores the agent default", { timeout }, async (t) => {
  const paths = newHome(t, { local: { ...local, compat: { ...local.compat, supportsReasoningEffort: true } } });
  const requests = stubChatCompletions(t, "Ok");
  await startNetwork(t);
  await startAt(t, paths.root);
  const person = await talkToAgent(t, "scout");
  const side = await person.newThread();
  const lineAfter = async (command: string): Promise<string> => {
    const { receipt } = await person.askIn(side.id, command);
    assert.equal(receipt.status, "answered");
    return (await person.replies(side.id)).find((reply) => reply.id === receipt.reply)?.text ?? "";
  };

  assert.match(await lineAfter("/effort high"), /high.*medium/, "reply reports both new and previous effort");
  assert.match(await lineAfter("/effort"), /high/, "bare /effort reports the active effort");
  assert.match(await lineAfter("/effort hardest"), /off\|low\|medium\|high\|xhigh\|max/, "invalid effort returns valid levels");
  assert.equal(requests.length, 0, "commands do not send model requests");

  await person.askIn(side.id, "hello");
  await person.ask("in the first thread");
  assert.match(await lineAfter("/effort default"), /medium.*high/);
  await person.askIn(side.id, "hello again");
  assert.deepEqual(
    requests.map((request) => request.body.reasoning_effort),
    ["high", "medium", "medium"],
    "override applies only to the target thread and clears on /effort default",
  );
});

test("a /model for a model the agent can't use is answered with those it can, and changes nothing", { timeout }, async (t) => {
  const paths = newHome(t, { local: several });
  const requests = stubChatCompletions(t, "Ok");
  await startNetwork(t);
  await startAt(t, paths.root);
  const person = await talkToAgent(t, "scout");
  const textOf = async (command: string): Promise<string> => {
    const { receipt } = await person.ask(command);
    assert.equal(receipt.status, "answered");
    return (await person.replies()).find((reply) => reply.id === receipt.reply)?.text ?? "";
  };

  const sameProvider = await textOf("/model local/gpt");
  for (const id of ["llama", "mistral", "qwen"]) assert.ok(sameProvider.includes(id), `${id} is among the models it says it can use`);
  assert.ok((await textOf("/model openai/gpt-5")).includes("local"), "and a provider it has no sign-in for is answered with those it has");
  assert.ok((await textOf("/model")).includes("local/qwen"), "with nothing after it, it says which model the thread runs on");
  await textOf("/model local/qwen");
  await textOf("/model not a model");
  assert.equal(requests.length, 0, "no request was made for any of these");

  await person.ask("hello");
  assert.deepEqual(requests.map((request) => request.body.model), ["qwen"]);
});

test("in a room /model is for the agents it names, or every agent with @all", { timeout }, async (t) => {
  const scout = newHome(t, { local: { ...several, apiKey: "key-scout" } });
  const bob = newHome(t, { local: { ...several, apiKey: "key-bob" } }, "bob");
  const requests = stubChatCompletions(t, "Ok");
  const { chat } = await startNetwork(t);
  await startAt(t, scout.root);
  await startAt(t, bob.root);
  const toScout = await talkToAgent(t, "scout");
  const toBob = await talkToAgent(t, "bob");
  const { person, pinned } = await roomWith(t, chat, "Ops", [toScout.partner, toBob.partner]);
  const members = { scout: toScout.partner.id, bob: toBob.partner.id };
  const say = (text: string): Promise<Message> => person.post(pinned.id, text, randomUUID());
  /** The receipt `agent` has left on a message, if it has left one. */
  const receiptOf = async (agent: keyof typeof members, message: Message): Promise<Receipt | undefined> =>
    (await person.read(pinned.id, null, 200)).find((each) => each.id === message.id)?.receipts.find((receipt) => receipt.memberId === members[agent]);
  const answered = (agent: keyof typeof members, message: Message): Promise<Receipt | undefined> =>
    eventually(() => receiptOf(agent, message), (found) => found !== undefined, { what: `${agent}'s receipt` });
  /** The models each agent's requests named, by the key that tells their homes apart. */
  const named = (key: string): string[] =>
    requests.filter((request) => request.headers.authorization === `Bearer ${key}`).map((request) => request.body.model);

  const onlyScout = await say("@scout /model local/llama");
  assert.equal((await answered("scout", onlyScout))?.status, "answered");
  // Each agent takes the events of the room in order, so once bob has answered this he is past the command.
  const hello = await say("@all hello");
  await Promise.all([answered("scout", hello), answered("bob", hello)]);
  assert.equal(await receiptOf("bob", onlyScout), undefined, "bob was not named and left no receipt");
  assert.deepEqual([named("key-scout"), named("key-bob")], [["llama"], ["qwen"]], "so scout runs on the model and bob on his own");

  const everyone = await say("@all /model local/mistral");
  assert.deepEqual(await Promise.all([answered("scout", everyone), answered("bob", everyone)]).then((all) => all.map((receipt) => receipt?.status)), ["answered", "answered"]);
  const again = await say("@all again");
  await Promise.all([answered("scout", again), answered("bob", again)]);
  assert.deepEqual([named("key-scout"), named("key-bob")], [["llama", "mistral"], ["qwen", "mistral"]]);

  const lines = (await person.read(pinned.id, null, 200)).filter((item) => item.kind === "message" && item.author.kind === "agent" && item.text !== "Ok");
  assert.deepEqual(lines.map((message) => message.author.id).sort(), [members.bob, members.scout, members.scout].sort(), "scout said a line for each command it was named in, and bob for the one that named everyone");

  // A /model that names nobody is for nobody: no agent acts on it, and no model reads it as text.
  const before = requests.length;
  const nobody = await say("/model local/llama");
  const last = await say("@all last");
  await Promise.all([answered("scout", last), answered("bob", last)]);
  assert.deepEqual([await receiptOf("scout", nobody), await receiptOf("bob", nobody)], [undefined, undefined]);
  assert.equal(requests.length - before, 2, "each agent made one request, for the message after the command");
});

test("two homes share no keys, instructions or history", { timeout }, async (t) => {
  const one = newHome(t, { local: { ...local, apiKey: "key-one" } }, "scout");
  const two = newHome(t, { local: { ...local, apiKey: "key-two" } }, "other");
  writeFileSync(one.soul, "You are the first agent.\n");
  writeFileSync(two.soul, "You are the second agent.\n");
  const requests = stubChatCompletions(t, "Ok");
  const { gateway } = await startNetwork(t);
  await startAt(t, one.root);
  await startAt(t, two.root);
  const toOne = await talkToAgent(t, "scout");
  const toTwo = await talkToAgent(t, "other");
  await eventually(() => agentsOf(gateway), (agents) => agents.length === 2, { what: "both agents to register" });
  assert.deepEqual((await agentsOf(gateway)).map((program) => program.name).sort(), ["other", "scout"]);

  await toOne.ask("hello from one");
  await toTwo.ask("hello from two");

  const fromOne = requests.find((request) => JSON.stringify(request.body.messages).includes("hello from one"));
  const fromTwo = requests.find((request) => JSON.stringify(request.body.messages).includes("hello from two"));
  assert.equal(fromOne?.headers.authorization, "Bearer key-one");
  assert.equal(fromTwo?.headers.authorization, "Bearer key-two");
  assert.match(String(fromOne.body.messages[0]?.content), /You are the first agent\./);
  assert.match(String(fromTwo.body.messages[0]?.content), /You are the second agent\./);
  assert.doesNotMatch(String(fromTwo.body.messages[0]?.content), /You are the first agent\./);
  const texts = async (home: string, thread: string): Promise<string[]> => {
    const { connection, session } = await attachThread(t, home, thread);
    t.after(() => connection.close());
    return session.view.items.flatMap((item) => (item.type === "user" ? [item.text.split("\n").at(-1) ?? ""] : []));
  };
  assert.deepEqual(await texts(one.root, toOne.thread.id), ["hello from one"]);
  assert.deepEqual(await texts(two.root, toTwo.thread.id), ["hello from two"]);
});

test("an agent that starts before the gateway and chat finds them when they come up", { timeout: 60_000 }, async (t) => {
  const paths = newHome(t);
  stubChatCompletions(t, "Found you.");
  const agent = await startAt(t, paths.root);
  assert.ok(agent.endpoint.socket, "it started without them");

  const { gateway } = await startNetwork(t);
  // The agent looks again after growing pauses, so a slow machine can make it a while.
  await eventually(() => agentsOf(gateway), (agents) => agents.length === 1, { what: "the agent to register", timeoutMs: 30_000 });
  const person = await talkToAgent(t, "scout");

  const { receipt } = await person.ask("are you there?", 30_000);

  assert.equal(receipt.status, "answered");
});

test("an agent and the gateway that both start again are the same member, in the same DM", { timeout }, async (t) => {
  const paths = newHome(t);
  stubChatCompletions(t, "Hello");
  const { gateway } = await startNetwork(t);
  const first = await startAt(t, paths.root);
  const before = await talkToAgent(t, "scout");
  await before.ask("first hello");
  await first.close();
  await gateway.outage();
  await gateway.recover();

  await startAt(t, paths.root);
  const after = await talkToAgent(t, "scout");
  const { receipt } = await after.ask("second hello");

  assert.deepEqual([after.partner.id, after.thread.id], [before.partner.id, before.thread.id]);
  assert.equal(receipt.status, "answered");
  assert.deepEqual((await after.replies()).map((reply) => reply.text), ["Hello", "Hello"], "the first exchange is still there");
  assert.deepEqual(await agentNames(gateway), ["scout"]);
});

test("a home whose name another member has is refused, and joins once its name is changed", { timeout }, async (t) => {
  const one = newHome(t);
  const two = newHome(t);
  stubChatCompletions(t, "Hello");
  const reported: string[] = [];
  t.mock.method(console, "error", (...lines: unknown[]) => void reported.push(lines.join(" ")));
  const { gateway } = await startNetwork(t);
  await startAt(t, one.root);
  const refused = await startAt(t, two.root);

  await eventually(async () => reported.find((report) => report.includes(two.config)), (found) => found !== undefined, {
    what: "the second agent to say which file to change",
  });
  assert.deepEqual(await agentNames(gateway), ["scout"], "the first keeps the name");
  assert.equal(readMembership(two.root)?.memberId, undefined, "and the second has no place on the roster");

  await refused.close();
  renameHome(two, "scout-two");
  await startAt(t, two.root);
  await eventually(() => agentNames(gateway), (names) => names.length === 2, { what: "the second agent to join" });
  assert.deepEqual(await agentNames(gateway), ["scout", "scout-two"]);
});

test("a home that kept its token but never heard it had joined joins again as the same member", { timeout }, async (t) => {
  const paths = newHome(t);
  stubChatCompletions(t, "Hello");
  const { gateway } = await startNetwork(t);
  // A first start that made and kept its token, joined, and ended before it wrote down the gateway's answer.
  const token = newToken();
  saveMembership(paths.root, { token });
  const first = await linkTestAgent(t, "scout", { token });
  const joined = first.you;
  await first.stop();

  await startAt(t, paths.root);
  const person = await talkToAgent(t, "scout");
  const { receipt } = await person.ask("hello");

  assert.equal(person.partner.id, joined.id);
  assert.equal(receipt.status, "answered");
  assert.deepEqual(await agentNames(gateway), ["scout"], "and the name is not taken by a second member");
  const saved = readMembership(paths.root);
  assert.ok(saved !== undefined);
  assert.equal(saved.memberId, joined.id);
  assert.equal(saved.token, token);
  assert.ok(saved.rosterId !== undefined, "the home keeps the roster's ID");
});

test("an agent keeps the name it joined with: changing agent.json after joining does not rename it", { timeout }, async (t) => {
  const paths = newHome(t);
  stubChatCompletions(t, "Hello");
  const { gateway } = await startNetwork(t);
  const running = await startAt(t, paths.root);
  const before = await talkToAgent(t, "scout");
  await before.ask("first hello");
  await running.close();

  // Changing agent.json after first join does not rename the agent on the roster.
  renameHome(paths, "ignored-name");
  await startAt(t, paths.root);
  const still = await talkToAgent(t, "scout");
  const { receipt } = await still.ask("second hello");

  assert.deepEqual([still.partner.id, still.thread.id], [before.partner.id, before.thread.id]);
  assert.equal(receipt.status, "answered");
  assert.deepEqual(await agentNames(gateway), ["scout"]);
});

test("a renamed agent, started again from its renamed home, keeps its member ID and thread, and answers to its new name", { timeout }, async (t) => {
  const paths = newHome(t);
  const requests = stubChatCompletions(t, "Hello");
  const { gateway, chat } = await startNetwork(t);
  const agent = await startAt(t, paths.root);
  const before = await talkToAgent(t, "scout");
  await before.ask("first hello");
  const member = before.partner;

  const observer = await gateway.connect();
  const roster = await observer.host.get(Roster, {}, BACKGROUND_CONTEXT);
  await until(() => roster.members.value.some((each) => each.id === member.id), "scout to appear on the roster");
  valueOf(await roster.rename({ member: member.id, name: "sparrow" }, BACKGROUND_CONTEXT));
  assert.equal(await agent.renamed, "sparrow");
  await agent.close();
  const home = join(dirname(paths.root), "sparrow");
  renameSync(paths.root, home);
  saveName(home, "sparrow");
  await startAt(t, home);

  // The DM stays the same channel and member ID, and existing messages resolve to the new author name.
  const after = await talkToAgent(t, "sparrow");
  assert.deepEqual([after.partner.id, after.thread.id], [member.id, before.thread.id]);
  const said = (await after.said()).filter((item): item is Message => item.kind === "message" && item.author.id === member.id);
  assert.deepEqual(said.map((message) => message.author.name), ["sparrow"]);
  assert.equal((await after.ask("second hello")).receipt.status, "answered");

  const { person, pinned } = await roomWith(t, chat, "Ops", [after.partner]);
  const mention = await person.post(pinned.id, "@sparrow, are you there?", randomUUID());
  const wake = (await eventually(
    () => person.read(pinned.id, null, 200).then((items) => items.find((each) => each.id === mention.id)?.receipts.find((receipt) => receipt.memberId === member.id)),
    (found) => found !== undefined,
    { what: "sparrow receipt for the mention" },
  )) as Receipt;
  assert.equal(wake.status, "answered");
  const system = String(requests.at(-1)?.body.messages[0]?.content);
  assert.ok(system.includes("You are sparrow, an agent in Shrimpy.") && !system.includes(paths.root), "its instructions have its new name and home");
  assert.deepEqual(await agentNames(gateway), ["sparrow"]);
});

test("no model, or one that cannot be used, stops the start before the home is claimed", { timeout }, async (t) => {
  const unusable = newHome(t, { local: { ...local, apiKey: undefined } });
  // A home that names no model, started with nothing that names one for it.
  const none = newHome(t, { local }, "rex");
  writeFileSync(none.config, JSON.stringify({ name: "rex" }));

  for (const paths of [unusable, none]) {
    await assert.rejects(startHomeAgent(paths.root).then((agent) => closeAfter(t, agent)), ModelSetupError);

    assert.equal(existsSync(join(paths.runtime, "owner.lock")), false);
    assert.equal(existsSync(paths.database), false);
  }
});

test("a folder that is not a home is left alone", { timeout }, async (t) => {
  const folder = tempDir(t, "not-a-home");

  await assert.rejects(startHomeAgent(folder).then((agent) => closeAfter(t, agent)), (error: Error) => error.message.includes(folder));

  assert.deepEqual(readdirSync(folder), []);
  assert.equal(existsSync(homePaths(folder).runtime), false);
});
