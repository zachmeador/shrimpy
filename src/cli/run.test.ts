import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SHRIMPY_RELEASE_NAME, SHRIMPY_VERSION } from "../lib/version/index.ts";
import { loadAll } from "./commands/index.ts";
import { runCli } from "./index.ts";
import { captureIo, useShrimpyDir } from "./testing/index.ts";

/** Run `shrimpy` with `args` in this process and return the code with what it printed. */
async function run(...args: string[]) {
  const cli = captureIo();
  const code = await runCli(args, cli.io);
  return { code, out: cli.out.join("\n"), err: cli.err.join("\n") };
}

/** The names a front page lists, each in the column before its description: `agent ...` is the group agent. */
function namesOn(page: string): Set<string> {
  const names = new Set<string>();
  for (const line of page.split("\n")) {
    const [listed = "", description] = line.trim().split(/ {2,}/);
    if (description === undefined) continue;
    for (const name of listed.replace(/^shrimpy /, "").replace(/ \.\.\.$/, "").split(", ")) {
      names.add(name.split(" ")[0] ?? "");
    }
  }
  return names;
}

/** The groups of the programs that `up` runs. The front page leaves them out, and their own help lists them. */
const PROGRAMS = ["gateway", "chat"];

test("every command is reached from the front page: it is on it, or its group is, and the group's help lists it", async (t) => {
  const folder = useShrimpyDir(t);
  const commands = await loadAll();

  const front = await run("--help");
  const bare = await run();

  assert.equal(front.code, 0);
  assert.equal(front.err, "");
  assert.equal(bare.code, 2, "with no command, away from a terminal, it prints the front page and exits with 2");
  assert.equal(bare.err, front.out);
  assert.ok(front.out.includes(folder), "and the page says where the Shrimpy folder is");

  const named = namesOn(front.out);
  for (const command of commands) {
    const [group = ""] = command.name.split(" ");
    const program = PROGRAMS.includes(group);
    assert.equal(named.has(group), !program, `${command.name}: ${group} is ${program ? "left off" : "on"} the front page`);
    if (!commands.some((each) => each.name.startsWith(`${group} `))) continue;
    // A command in a group is found in the group's help, which is the help of the group's name.
    const help = await run(group, "--help");
    assert.equal(help.code, 0, group);
    assert.match(help.out, new RegExp(`^  ${command.name}( |$)`, "m"), `${command.name} is in the help of ${group}`);
  }
});

test("--version and the front page say the version and the release's name", async () => {
  for (const args of [["--version"], ["--help"]]) {
    const result = await run(...args);
    assert.equal(result.code, 0, args.join(" "));
    assert.ok(result.out.includes(SHRIMPY_VERSION) && result.out.includes(SHRIMPY_RELEASE_NAME), result.out);
  }
});

test("a command that does not exist is refused with 2, and says where to find the ones that do", async () => {
  const cases: [string[], string][] = [
    [["nope"], "shrimpy --help"],
    [["constructor"], "shrimpy --help"],
    [["agent", "nope"], "shrimpy agent --help"],
    [["agent"], "shrimpy agent --help"],
  ];
  for (const [args, finder] of cases) {
    const result = await run(...args);
    assert.equal(result.code, 2, args.join(" "));
    assert.equal(result.out, "");
    assert.ok(result.err.includes(args.join(" ")) && result.err.includes(finder), result.err);
    assert.equal(result.err.split("\n").length, 1, "and the list of commands is not printed after it");
  }
});

test("a command used wrongly exits with 2, and shows what was wrong and its usage", async () => {
  const commands = await loadAll();
  // Each case is the command, the arguments it was given, and what it names as wrong, where that is something given.
  const cases: [string, string[], string | undefined][] = [
    ["agent init", [], "<agent>"],
    ["agent init", ["scout", "--model", "qwen"], "qwen"],
    ["agent serve", ["h", "--fast"], "--fast"],
    ["sessions steer", ["th_1", "one", "two"], "two"],
    ["run", ["scout", "   "], undefined],
  ];
  for (const [name, args, wrong] of cases) {
    const command = commands.find((each) => each.name === name);
    assert.ok(command, name);
    const result = await run(...name.split(" "), ...args);
    assert.equal(result.code, 2, `${name} ${args.join(" ")}`);
    if (wrong !== undefined) assert.ok(result.err.includes(wrong), `${name} ${args.join(" ")} -> ${result.err}`);
    assert.ok(result.err.includes(command.usage), result.err);
  }
});

test("--agent names the agent wherever it is typed, before the command's name too", async (t) => {
  const home = join(useShrimpyDir(t), "agents", "scout");
  assert.equal((await run("agent", "init", "scout")).code, 0);

  const after = await run("triggers", "--agent", home);
  assert.notEqual(after.code, 2, after.err);
  assert.deepEqual(await run("--agent", home, "triggers"), after);
  assert.deepEqual(await run(`--agent=${home}`, "triggers"), after);
  assert.deepEqual(await run("sessions", "--agent", home, "list"), await run("sessions", "list", "--agent", home));
});

test("the words after a command's name reach it in the order typed, so an option missing its value is refused", async (t) => {
  const home = join(useShrimpyDir(t), "agents", "scout");
  assert.equal((await run("agent", "init", "scout")).code, 0);

  const refused = await run("triggers", "add", "example", "--every", "1h", "--then", "note", "--check", "--agent", home, "weekly notes");
  assert.equal(refused.code, 2, refused.err);
  assert.equal(existsSync(join(home, "triggers", "example.md")), false);
});

function suggested(err: string): string[] | undefined {
  const [line = ""] = err.split("\n");
  const at = line.indexOf("shrimpy ");
  return at === -1 ? undefined : line.slice(at + "shrimpy ".length).split(" ");
}

test("a word that may be a misplaced agent name gets a command to try, typed rightly, where nothing else is meant", async (t) => {
  useShrimpyDir(t);
  const misplaced: [string[], string][] = [
    [["agent", "status", "crab"], "agent status"],
    [["models", "crab", "--json"], "models"],
    [["sessions", "crab", "read", "th_1"], "sessions read th_1"],
    [["agent", "crab", "context"], "agent context"],
    [["triggers", "crab", "show", "nightly"], "triggers show nightly"],
    [["triggers", "crab", "add", "nightly", "--every", "1h", "--then", "note", "--check", "true"], "triggers add nightly"],
    [["run", "--agent", "crab", "hi"], "run crab hi"],
  ];
  for (const [args, chosen] of misplaced) {
    const refused = await run(...args);
    const suggestion = suggested(refused.err) ?? [];
    assert.equal(refused.code, 2, args.join(" "));
    assert.ok(suggestion.join(" ").startsWith(chosen) && suggestion.includes("crab"), `${args.join(" ")} -> ${refused.err}`);
    assert.notEqual((await run(...suggestion)).code, 2, `${suggestion.join(" ")} is typed rightly`);
  }

  const meantOtherwise = [
    ["sessions", "steer", "th_1", "ask", "crab", "now"],
    ["agent", "status", "crab", "--agent", "scout"],
    ["agent", "status", "crab", "scout"],
    ["sessions", "crab"],
    ["triggers", "crab"],
    ["run", "scout", "--agent", "crab", "hi"],
    ["run", "--agent", "crab", "--agent", "scout", "hi"],
  ];
  for (const args of meantOtherwise) {
    const refused = await run(...args);
    const suggestion = suggested(refused.err);
    assert.equal(refused.code, 2, args.join(" "));
    assert.ok(!refused.err.includes("--agent crab"), `${args.join(" ")} -> ${refused.err}`);
    if (suggestion !== undefined) assert.notEqual((await run(...suggestion)).code, 2, `${suggestion.join(" ")} is typed rightly`);
  }
  const pointed = await run("triggers", "crab");
  assert.ok(pointed.err.includes("shrimpy triggers --help"), pointed.err);
});
