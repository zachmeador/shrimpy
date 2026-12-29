import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { loadHome, readMembership } from "../contracts/agent/node.ts";
import { writeLink } from "../contracts/gateway/index.ts";
import { commandLines, onTheRoster, shrimpy, useShrimpyDir } from "./testing/index.ts";
import { startTestGateway } from "../contracts/gateway/testing/index.ts";

/*
 * `join` with the link of an agent's invitation, as a command in a process of its own, against a gateway that listens
 * on loopback. The pairing of two folders, from the invitation to an agent that answers, is in pairing.test.ts,
 * `join` for a machine of the person's own is in machine.test.ts, and what it does when the gateway does not answer is in
 * commands/join.test.ts.
 */

const timeout = 90_000;

/** A gateway that listens on loopback, and the person's connection to it, which makes the invitations. */
async function gatewayThatLetsIn(t: TestContext) {
  const gateway = await startTestGateway(t, { listen: [{ host: "127.0.0.1", port: 0 }] });
  const [address] = gateway.listening.listen;
  assert.ok(address);
  const person = await onTheRoster(t);
  /** The link of an invitation for `name`, as `invite` prints it. */
  const linkFor = async (name: string): Promise<string> => {
    const { code, fingerprint } = await person.invite(name);
    return writeLink({ name, address, code, fingerprint });
  };
  return { address, gateway, person, linkFor };
}

test("join makes the home for the agent the link names, joins with it, and says what to do next", { timeout }, async (t) => {
  const { address, gateway, person, linkFor } = await gatewayThatLetsIn(t);
  const folder = useShrimpyDir(t);
  const link = await linkFor("crab");

  const joined = await shrimpy(["join", link]);

  assert.equal(joined.code, 0, joined.stderr);
  const home = join(folder, "agents", "crab");
  const made = loadHome(home);
  assert.deepEqual([made.name, made.model], ["crab", undefined], "a home that names no model");
  const crab = (await person.members()).find((member) => member.name === "crab");
  assert.equal(crab?.kind, "agent");
  assert.deepEqual(readMembership(home)?.gateway, { ...address, fingerprint: gateway.listening.fingerprint });
  assert.equal(readMembership(home)?.memberId, crab.id);
  assert.deepEqual(commandLines(joined.stdout), ["shrimpy login", "shrimpy up"], "the folder has no model, so signing in is first");

  // With a model in the folder, there is only starting left.
  mkdirSync(join(folder, "providers"));
  writeFileSync(join(folder, "providers", "default-model.json"), JSON.stringify({ provider: "local", id: "test-model" }));
  const second = await shrimpy(["join", await linkFor("rex")]);
  assert.equal(second.code, 0, second.stderr);
  assert.deepEqual(commandLines(second.stdout), ["shrimpy up"]);

  // Pasting the used link again is refused by the gateway, and leaves the home's membership untouched.
  const beforeRetry = readMembership(home);
  const again = await shrimpy(["join", link]);
  assert.equal(again.code, 1);
  assert.deepEqual(readMembership(home), beforeRetry);

  // Inviting crab again and joining replaces its token on the same member ID.
  const replaced = await shrimpy(["join", await linkFor("crab")]);
  assert.equal(replaced.code, 0, replaced.stderr);
  const afterReplace = readMembership(home);
  assert.ok(afterReplace !== undefined);
  assert.equal(afterReplace.memberId, crab.id, "same member ID");
  assert.notEqual(afterReplace.token, beforeRetry?.token, "new token");
  assert.equal(afterReplace.joining, undefined, "no leftover pending join");
  assert.equal((await person.members()).filter((member) => member.name === "crab").length, 1);
});

test("rejoining without --harness preserves an existing external-harness agent", { timeout }, async (t) => {
  const { linkFor } = await gatewayThatLetsIn(t);
  const folder = useShrimpyDir(t);
  const first = await shrimpy(["join", await linkFor("crab"), "--harness", "agy"]);
  assert.equal(first.code, 0, first.stderr);

  const again = await shrimpy(["join", await linkFor("crab")]);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(loadHome(join(folder, "agents", "crab")).harness?.kind, "agy");
  assert.ok(again.stdout.includes("crab runs agy"), again.stdout);
  assert.deepEqual(commandLines(again.stdout), ["shrimpy up"], "should not prompt for Pi login");
});

test("join makes nothing of text that is not a link or a name no agent can have", { timeout }, async (t) => {
  const folder = useShrimpyDir(t);
  const address = { host: "127.0.0.1", port: 7447 };
  const fingerprint = "ocKmkNBacmPG6VxrlnuW3Q";

  for (const wrong of [
    "not a link",
    "crab",
    writeLink({ name: "../elsewhere", address, code: "K7Q2-9FXD", fingerprint }),
    writeLink({ name: "Scout Bot", address, code: "K7Q2-9FXD", fingerprint }),
  ]) {
    assert.equal((await shrimpy(["join", wrong])).code, 2, wrong);
  }

  assert.equal(existsSync(folder), false, "and the Shrimpy folder is as it was");
});

test("join finds the home of an agent renamed while stopped, and refuses that home an invitation for another agent", { timeout }, async (t) => {
  const { person, linkFor } = await gatewayThatLetsIn(t);
  const folder = useShrimpyDir(t);
  const homeOf = (name: string) => join(folder, "agents", name);
  const joinedAs = async (name: string) => {
    const joined = await shrimpy(["join", await linkFor(name)]);
    assert.equal(joined.code, 0, joined.stderr);
    const id = readMembership(homeOf(name))?.memberId;
    assert.ok(id !== undefined);
    return id;
  };

  // An agent renamed on the gateway while it was stopped still has its old name here. An invitation for its new name lets its own home in.
  const rex = await joinedAs("rex");
  const before = readMembership(homeOf("rex"));
  await person.rename(rex, "otter");
  writeFileSync(join(homeOf("rex"), "SOUL.md"), "Rex's own words.");
  const again = await shrimpy(["join", await linkFor("otter")]);
  assert.equal(again.code, 0, again.stderr);
  assert.ok(again.stdout.includes(homeOf("otter")), again.stdout);
  assert.equal(existsSync(homeOf("rex")), false, "its folder has its new name");
  assert.equal(readFileSync(join(homeOf("otter"), "SOUL.md"), "utf8"), "Rex's own words.");
  assert.equal(readMembership(homeOf("otter"))?.memberId, rex);
  assert.notEqual(readMembership(homeOf("otter"))?.token, before?.token, "with the new token");
  assert.equal(loadHome(homeOf("otter")).name, "otter");

  // An invitation for a new agent reusing the old name is rejected by the renamed agent's home without modifying its membership.
  const pike = await joinedAs("pike");
  await person.rename(pike, "perch");
  const kept = readMembership(homeOf("pike"));
  assert.equal((await shrimpy(["join", await linkFor("pike")])).code, 1);
  assert.deepEqual(readMembership(homeOf("pike")), kept);
  assert.deepEqual(
    (await person.members()).filter((member) => [rex, pike].includes(member.id)).map((member) => member.name),
    ["otter", "perch"],
  );
});

test("joining as an agent renamed while stopped leaves what already has its new name alone, and never leaves the agent two homes", { timeout }, async (t) => {
  const { person, linkFor } = await gatewayThatLetsIn(t);
  const folder = useShrimpyDir(t);
  const homeOf = (name: string) => join(folder, "agents", name);
  const homes = () => readdirSync(join(folder, "agents")).filter((name) => !name.startsWith(".")).sort();
  const joinWith = async (name: string) => shrimpy(["join", await linkFor(name)]);
  const first = await linkFor("rex");
  assert.equal((await shrimpy(["join", first])).code, 0);
  const second = await linkFor("rex");
  assert.equal((await shrimpy(["join", second])).code, 0);
  const rex = readMembership(homeOf("rex"));
  assert.ok(rex?.memberId !== undefined);

  // A link that is no good any more makes no home that a later one could take for the agent's.
  const stale = await linkFor("rex");
  await person.rename(rex.memberId, "otter");
  assert.equal((await shrimpy(["join", stale.replace("rex@", "otter@")])).code, 1);
  assert.deepEqual(homes(), ["rex"]);

  // A folder with the new name that is no home keeps its files, and the agent its own home.
  mkdirSync(homeOf("otter"));
  writeFileSync(join(homeOf("otter"), "notes.txt"), "Not Shrimpy's.");
  const joined = await joinWith("otter");
  assert.equal(joined.code, 0, joined.stderr);
  assert.ok(joined.stderr.includes(homeOf("otter")), "it says why the home stays");
  assert.deepEqual(readdirSync(homeOf("otter")), ["notes.txt"]);
  const now = readMembership(homeOf("rex"));
  assert.deepEqual([now?.memberId, loadHome(homeOf("rex")).name], [rex.memberId, "otter"]);
  assert.notEqual(now?.token, rex.token);

  // A used link is refused, and leaves the home of the agent it let in as it is, whatever the agent is called now.
  const kept = readdirSync(homeOf("rex"));
  for (const used of [first, second]) {
    assert.equal((await shrimpy(["join", used])).code, 1);
    assert.deepEqual([homes(), readMembership(homeOf("rex")), loadHome(homeOf("rex")).name], [["otter", "rex"], now, "otter"]);
  }
  assert.deepEqual(readdirSync(homeOf("rex")), kept);

  // With a copy of the home beside it, nothing says which is the agent's, and neither is touched.
  cpSync(homeOf("rex"), homeOf("backup"), { recursive: true });
  const unclear = await joinWith("otter");
  assert.equal(unclear.code, 1);
  assert.ok(unclear.stderr.includes(homeOf("rex")) && unclear.stderr.includes(homeOf("backup")), unclear.stderr);
  assert.deepEqual([readMembership(homeOf("rex")), readMembership(homeOf("backup"))], [now, now]);
  assert.ok((await person.ways()).some((way) => way.member === rex.memberId), "its token still works");
});

test("a rejoin that couldn't finish renaming the home still lets the agent in, and the next one finishes it", { timeout, skip: process.getuid?.() === 0 && "root can write anywhere" }, async (t) => {
  const { person, linkFor } = await gatewayThatLetsIn(t);
  const folder = useShrimpyDir(t);
  const homeOf = (name: string) => join(folder, "agents", name);
  assert.equal((await shrimpy(["join", await linkFor("rex")])).code, 0);
  const rex = readMembership(homeOf("rex"));
  assert.ok(rex?.memberId !== undefined);
  await person.rename(rex.memberId, "otter");

  // The folder can move, and agent.json in it can't be written.
  chmodSync(homeOf("rex"), 0o500);
  const cut = await shrimpy(["join", await linkFor("otter")]).finally(() => chmodSync(homeOf(existsSync(homeOf("rex")) ? "rex" : "otter"), 0o700));
  assert.equal(cut.code, 0, cut.stderr);
  assert.notEqual(cut.stderr, "", "it says what is left to do");
  const [now] = readdirSync(join(folder, "agents")).filter((name) => !name.startsWith("."));
  assert.ok(now !== undefined);
  assert.notEqual(readMembership(homeOf(now))?.token, rex.token, "the home has the token that works");

  const again = await shrimpy(["join", await linkFor("otter")]);
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual(readdirSync(join(folder, "agents")).filter((name) => !name.startsWith(".")), ["otter"]);
  assert.deepEqual([loadHome(homeOf("otter")).name, readMembership(homeOf("otter"))?.memberId], ["otter", rex.memberId]);
});
