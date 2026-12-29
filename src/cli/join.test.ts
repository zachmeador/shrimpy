import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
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

