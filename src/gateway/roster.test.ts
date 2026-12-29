import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { HelloRefusedError, Roster, type Answer, type Member, valueOf } from "../contracts/gateway/index.ts";
import { newToken, sayHello, thisMachine } from "../contracts/gateway/node.ts";
import { migrationCopy } from "../lib/migration/node.ts";
import { tempDir, until } from "../lib/testing/index.ts";
import { SHRIMPY_VERSION } from "../lib/version/index.ts";
import { connectTestClient, Echo, linkTestAgent } from "../contracts/gateway/testing/index.ts";
import { openRoster, ROSTER_FORMAT, type RosterStep } from "./roster/index.ts";
import { startGatewayInProcess } from "./testing/index.ts";

const timeout = 30_000;
const context = BACKGROUND_CONTEXT;

test("a client holding the roster sees an agent arrive, and become reachable once its program is linked", { timeout }, async (t) => {
  const gateway = await startGatewayInProcess(t);
  const place = { path: gateway.socket };
  const you = await connectTestClient(t, place);
  const roster = you.host.hold(Roster, {}, context);
  await until(() => roster.state.value.kind === "live", "the roster to bind");
  assert.equal(roster.you.value?.kind, "person");
  assert.deepEqual(roster.members.value.map(({ name, reachable }) => ({ name, reachable })), [{ name: you.you?.name, reachable: false }]);

  await linkTestAgent(t, "scout", { place });

  await until(
    () => roster.members.value.some((member) => member.name === "scout" && member.reachable),
    "scout to arrive on the roster and be reachable",
  );
  const scout = roster.members.value.find((member) => member.name === "scout");
  assert.equal(scout?.kind, "agent");
  assert.equal(scout.admin, true, "the first agent is an admin");
  assert.deepEqual(roster.programs.value, [{ kind: "agent", name: "scout", member: scout.id, shrimpy: SHRIMPY_VERSION, machine: thisMachine() }]);
  assert.deepEqual(scout.where, { machine: thisMachine(), home: "/home/scout" }, "the roster keeps where its hello came from");
});

test("taking a device's token back ends what it holds as revoked, closes its link, and lets it in no more", { timeout }, async (t) => {
  const gateway = await startGatewayInProcess(t, { listen: [{ host: "127.0.0.1", port: 0 }] });
  const [address] = gateway.listening;
  assert.ok(address);
  const entry = { ...address, fingerprint: gateway.fingerprint };
  const you = await connectTestClient(t, { path: gateway.socket });
  const yours = await you.host.get(Roster, {}, context);
  const scout = await linkTestAgent(t, "scout", { place: { path: gateway.socket } });

  const invitation = await yours.inviteDevice(context);
  assert.equal(invitation.kind, "done");
  const token = newToken();
  const joined = await sayHello(entry, { kind: "join", name: null, token, code: invitation.value.code });
  joined.linked.drop();
  assert.equal(joined.welcome.you?.id, you.you?.id, "a device is you");

  const device = await connectTestClient(t, entry, token);
  const roster = await device.host.get(Roster, {}, context);
  const echo = device.host.hold(Echo, { agent: scout.you.id }, context);
  await until(() => echo.state.value.kind === "live", "the device's hold at scout to bind");
  await until(() => yours.ways.value.some((each) => each.kind === "device"), "you to see the device's way in");
  const way = yours.ways.value.find((each) => each.kind === "device");
  assert.deepEqual(echo.caller.value, { kind: "person", member: you.you?.id, way: { kind: "device", id: way?.id } });
  assert.equal(way?.label, hostname(), "the device is labelled with the machine its hello came from");

  const taken = await yours.takeBack({ way: way.id }, context);
  assert.equal(taken.kind, "done");

  await until(() => roster.state.value.kind === "ended", "the device's roster to end");
  const ended = roster.state.value;
  assert.ok(ended.kind === "ended" && ended.error.code === "forbidden" && ended.error.reason === "revoked");
  await device.closed;
  assert.notEqual(echo.state.value.kind, "live");
  assert.equal(yours.state.value.kind, "live", "your own link is untouched");
  await until(() => !yours.ways.value.some((each) => each.kind === "device"), "the device's way to go");
  await assert.rejects(
    connectTestClient(t, entry, token),
    (error) => error instanceof HelloRefusedError && error.reason === "unknown_token",
  );
});

test("a roster from before 3.0.0 is refused, naming the release to update through, and left as it is", { timeout }, async (t) => {
  for (const old of [
    JSON.stringify({ version: 1, members: [{ id: "mem_you", kind: "person", name: "zach", recognizedBy: { osUser: "zach" } }] }),
    JSON.stringify({ version: 2, members: [{ id: "mem_you", kind: "person", name: "zach" }], ways: [] }),
    JSON.stringify({ version: 3, id: "ros_from1point0", members: [{ id: "mem_you", kind: "person", name: "zach", recognizedBy: {} }] }),
  ]) {
    const dataDir = tempDir(t, "gateway-data");
    const file = join(dataDir, "state", "roster.json");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, old);

    await assert.rejects(
      startGatewayInProcess(t, { dataDir }),
      (error: Error) => error.message.includes(dataDir) && error.message.includes(`shrimpy update ${ROSTER_FORMAT.oldest.release}`),
    );

    assert.equal(readFileSync(file, "utf8"), old);
    assert.equal(existsSync(join(dataDir, "state", "key.pem")), false);
  }
});

test("the next release copies the roster aside and migrates it, and this one then refuses it, naming the copy, until the copy is put back", (t) => {
  const dataDir = tempDir(t, "gateway-update");
  const file = join(dataDir, "state", "roster.json");
  const token = newToken();
  const names = (roster: { members(): { name: string }[] }): string[] => roster.members().map((member) => member.name);
  // The next release keeps every name in lower case.
  const lowerCase: RosterStep = {
    version: ROSTER_FORMAT.current + 1,
    migrate: (roster) => ({ ...roster, members: (roster.members as { name: string }[]).map((member) => ({ ...member, name: member.name.toLowerCase() })) }),
  };
  const next = { ...ROSTER_FORMAT, current: lowerCase.version, steps: [...ROSTER_FORMAT.steps, lowerCase] };
  assert.equal(openRoster(dataDir, "Zach").join("Scout", token).kind, "done");

  const updated = openRoster(dataDir, "Zach", next);
  assert.deepEqual(names(updated), ["zach", "scout"]);
  assert.equal(updated.recognize(token)?.member.name, "scout");
  const copy = migrationCopy(file);
  assert.ok(existsSync(copy));

  assert.throws(
    () => openRoster(dataDir, "Zach"),
    (error: Error) => error.message.includes(copy),
  );

  renameSync(copy, file);
  assert.deepEqual(names(openRoster(dataDir, "Zach")), ["Zach", "Scout"]);
});

test("taking back an agent's token keeps its entry, and inviting it again replaces the token and drops the old link", { timeout }, async (t) => {
  const gateway = await startGatewayInProcess(t, { listen: [{ host: "127.0.0.1", port: 0 }] });
  const [address] = gateway.listening;
  assert.ok(address);
  const entry = { ...address, fingerprint: gateway.fingerprint };
  const you = await connectTestClient(t, { path: gateway.socket });
  const yours = await you.host.get(Roster, {}, context);
  const rosterId = yours.id.value;
  assert.match(rosterId, /^ros_/);

  // First invite + join creates scout with a token.
  const firstInvite = await yours.invite({ name: "scout" }, context);
  assert.equal(firstInvite.kind, "done");
  const firstToken = newToken();
  const joined = await sayHello(entry, { kind: "join", name: "scout", token: firstToken, code: firstInvite.value.code });
  joined.linked.drop();
  assert.equal(joined.welcome.roster, rosterId);
  const scoutId = joined.welcome.you?.id;
  assert.ok(scoutId !== undefined);

  const running = await linkTestAgent(t, "scout", { place: entry, token: firstToken, roster: rosterId });
  const scoutsRoster = await running.host.get(Roster, {}, context);
  await until(() => yours.members.value.some((member) => member.id === scoutId && member.reachable), "scout to be reachable");
  const firstWay = yours.ways.value.find((way) => way.member === scoutId);
  assert.ok(firstWay !== undefined);

  // Inviting an existing agent replaces its token on join, revoking the old way and dropping the old link.
  const secondInvite = await yours.invite({ name: "SCOUT" }, context);
  assert.equal(secondInvite.kind, "done");
  const secondToken = newToken();
  const replaced = await sayHello(entry, { kind: "join", name: "scout", token: secondToken, code: secondInvite.value.code });
  replaced.linked.drop();
  assert.equal(replaced.welcome.you?.id, scoutId, "same member ID");
  assert.equal(replaced.welcome.you.name, "scout", "canonical roster spelling");

  await until(() => scoutsRoster.state.value.kind === "ended", "the old link's roster to end as revoked");
  const ended = scoutsRoster.state.value;
  assert.ok(ended.kind === "ended" && ended.error.code === "forbidden" && ended.error.reason === "revoked");
  await running.stop();
  await assert.rejects(
    connectTestClient(t, entry, firstToken),
    (error) => error instanceof HelloRefusedError && error.reason === "unknown_token",
    "the old token is gone",
  );

  // Taking back the new token leaves scout's entry and name intact, with no way in.
  const secondWay = yours.ways.value.find((way) => way.member === scoutId);
  assert.ok(secondWay !== undefined && secondWay.id !== firstWay.id);
  assert.equal((await yours.takeBack({ way: secondWay.id }, context)).kind, "done");
  await until(() => !yours.ways.value.some((way) => way.member === scoutId), "scout's way to go");
  assert.equal(yours.members.value.some((member) => member.id === scoutId && member.name === "scout" && !member.reachable), true);

  // Inviting the person's name is still refused.
  const personName = you.you?.name ?? "";
  const refused = await yours.invite({ name: personName }, context);
  assert.equal(refused.kind, "refused");
  assert.equal(refused.reason, "name_taken");

  // Roster ID persists across restarts.
  await gateway.close();
  const restarted = await startGatewayInProcess(t, { dataDir: gateway.dataDir });
  const again = await connectTestClient(t, { path: restarted.socket });
  const rosterAgain = await again.host.get(Roster, {}, context);
  assert.equal(rosterAgain.id.value, rosterId);
});

test("removing an agent revokes its link, withdraws its invitations, frees its name, and never reuses its ID", { timeout }, async (t) => {
  const gateway = await startGatewayInProcess(t, { listen: [{ host: "127.0.0.1", port: 0 }] });
  const [address] = gateway.listening;
  assert.ok(address);
  const entry = { ...address, fingerprint: gateway.fingerprint };
  const place = { path: gateway.socket };
  const you = await connectTestClient(t, place);
  const yours = await you.host.get(Roster, {}, context);
  const scoutToken = newToken();
  const scout = await linkTestAgent(t, "scout", { place, token: scoutToken });
  const rex = await linkTestAgent(t, "rex", { place });
  const scoutsRoster = await scout.host.get(Roster, {}, context);
  const rexsRoster = await rex.host.get(Roster, {}, context);

  // Non-admin agent is refused; person cannot be removed.
  assert.equal((await rexsRoster.remove({ member: scout.you.id }, context)).kind, "refused");
  assert.equal((await yours.remove({ member: you.you?.id ?? "" }, context)).kind, "refused");

  // Issue a replacement invitation before removing scout; removing scout must withdraw it.
  const pending = await yours.invite({ name: "scout" }, context);
  assert.equal(pending.kind, "done");

  assert.equal((await yours.remove({ member: scout.you.id }, context)).kind, "done");
  await until(() => scoutsRoster.state.value.kind === "ended", "scout's roster hold to end as revoked");
  const ended = scoutsRoster.state.value;
  assert.ok(ended.kind === "ended" && ended.error.code === "forbidden" && ended.error.reason === "revoked");
  await scout.stop();
  await until(() => !yours.members.value.some((member) => member.id === scout.you.id), "scout to leave the roster");
  assert.equal(yours.ways.value.some((way) => way.member === scout.you.id), false);
  assert.equal(yours.programs.value.some((program) => program.member === scout.you.id), false);

  // The pending invitation was withdrawn and the old token is turned away as removed.
  await assert.rejects(
    sayHello(entry, { kind: "join", name: "scout", token: newToken(), code: pending.value.code }),
    HelloRefusedError,
  );
  await assert.rejects(
    connectTestClient(t, entry, scoutToken),
    (error) => error instanceof HelloRefusedError && error.reason === "removed",
  );

  // A new agent can take the freed name and gets a fresh member ID.
  const reborn = await linkTestAgent(t, "scout", { place });
  assert.notEqual(reborn.you.id, scout.you.id);
});

test("reconnecting with another name in hello does not rename the agent", { timeout }, async (t) => {
  const gateway = await startGatewayInProcess(t);
  const place = { path: gateway.socket };
  const token = newToken();
  const scout = await linkTestAgent(t, "scout", { place, token });
  await scout.stop();

  const reconnected = await linkTestAgent(t, "other", { place, token });
  assert.equal(reconnected.you.id, scout.you.id);
  assert.equal(reconnected.you.name, "scout");
});

/** Run `asked` and return its refusal error message. */
async function refusalOf(asked: () => Promise<unknown>): Promise<string> {
  try {
    await asked();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected gateway to refuse the request, but it succeeded.");
}

/** Call `roster.rename` and unwrap the result, throwing the refusal message on failure. */
const askRename = async (
  roster: { rename(params: { member: string; name: string }, context: unknown): Promise<Answer<Member>> },
  member: string,
  name: string,
): Promise<Member> => valueOf(await roster.rename({ member, name }, context));

test("admin renames an agent and propagates the new name across roster views and disk", { timeout }, async (t) => {
  const gateway = await startGatewayInProcess(t);
  const place = { path: gateway.socket };
  const you = await connectTestClient(t, place);
  const roster = await you.host.get(Roster, {}, context);
  const scout = await linkTestAgent(t, "scout", { place });
  await until(() => roster.members.value.some((member) => member.id === scout.you.id), "scout to appear on the roster");
  const scoutRoster = await scout.host.get(Roster, {}, context);

  const renamed = valueOf(await roster.rename({ member: scout.you.id, name: "sparrow" }, context));
  assert.deepEqual(renamed, { id: scout.you.id, kind: "agent", name: "sparrow", admin: true }, "returns the same member with the new name");

  await until(() => roster.members.value.find((member) => member.id === scout.you.id)?.name === "sparrow", "client roster to update to sparrow");
  await until(() => scoutRoster.you.value?.name === "sparrow", "agent's own roster view to update to sparrow");
  const entry = roster.members.value.find((member) => member.id === scout.you.id);
  assert.equal(entry?.reachable, true, "agent stays connected as the same member");
  await until(
    () => roster.programs.value.find((program) => program.member === scout.you.id)?.name === "sparrow",
    "connected program list to update to sparrow",
  );
  const file = JSON.parse(readFileSync(join(gateway.dataDir, "state", "roster.json"), "utf8")) as { members: { id: string; name: string }[] };
  assert.ok(file.members.some((member) => member.id === scout.you.id && member.name === "sparrow"), "roster.json persists the new name");
  assert.ok(!file.members.some((member) => member.name === "scout"), "old name removed from roster.json");

  // Reconnecting with the old name in hello still resolves to the renamed member.
  await scout.stop();
  const hello = await sayHello(place, { kind: "agent", name: "scout", token: scout.token, roster: scout.roster, home: "/home/scout" });
  hello.linked.drop();
  assert.equal(hello.welcome.you?.name, "sparrow");
});

test("renamed agent persists across gateway restarts and reconnects under its new name", { timeout }, async (t) => {
  const dataDir = tempDir(t, "gateway-data");
  const placeOf = (socket: string) => ({ path: socket });
  const first = await startGatewayInProcess(t, { dataDir });
  const scout = await linkTestAgent(t, "scout", { place: placeOf(first.socket) });
  const you = await connectTestClient(t, placeOf(first.socket));
  const roster = await you.host.get(Roster, {}, context);
  await until(() => roster.members.value.some((member) => member.id === scout.you.id), "scout to appear on the roster");
  valueOf(await roster.rename({ member: scout.you.id, name: "sparrow" }, context));
  await scout.stop();
  await first.close();

  const again = await startGatewayInProcess(t, { dataDir });
  const againRoster = await (await connectTestClient(t, placeOf(again.socket))).host.get(Roster, {}, context);
  await until(() => againRoster.members.value.some((member) => member.id === scout.you.id), "renamed member to reload after gateway restart");
  const kept = againRoster.members.value.find((member) => member.id === scout.you.id);
  assert.equal(kept?.name, "sparrow", "persists new name with same member ID");

  const back = await linkTestAgent(t, "sparrow", { place: placeOf(again.socket), token: scout.token });
  assert.equal(back.you.id, scout.you.id, "existing token authenticates as the same member");
  assert.equal(back.you.name, "sparrow");
});

test("invalid and unauthorized renames are refused without modifying the roster", { timeout }, async (t) => {
  const gateway = await startGatewayInProcess(t);
  const place = { path: gateway.socket };
  const you = await connectTestClient(t, place);
  const roster = await you.host.get(Roster, {}, context);
  const scout = await linkTestAgent(t, "scout", { place });
  const rex = await linkTestAgent(t, "rex", { place });
  await until(() => roster.members.value.length === 3, "all three members to appear on the roster");
  const unchanged = async (): Promise<void> =>
    assert.deepEqual(roster.members.value.map(({ id, name }) => [id, name]), [
      [you.you?.id ?? "", you.you?.name ?? ""],
      [scout.you.id, "scout"],
      [rex.you.id, "rex"],
    ]);

  // Non-admin agent is refused with the list of admins.
  const rexRoster = await rex.host.get(Roster, {}, context);
  const refused = await refusalOf(() => askRename(rexRoster, scout.you.id, "sparrow"));
  assert.ok(refused.includes(scout.you.name) && refused.includes(you.you?.name ?? ""), "refusal lists the admins");
  await unchanged();

  // Invalid agent names and blank strings are refused.
  await refusalOf(() => askRename(roster, scout.you.id, "Sparrow Jr"));
  await refusalOf(() => askRename(roster, scout.you.id, "   "));
  await unchanged();

  // Conflicting member names (case-insensitive) are refused.
  await refusalOf(() => askRename(roster, scout.you.id, you.you?.name ?? ""));
  await refusalOf(() => askRename(roster, scout.you.id, "REX"));
  await unchanged();

  // User accounts cannot be renamed through the roster.
  await refusalOf(() => askRename(roster, you.you?.id ?? "", "Zachary"));
  await unchanged();

  // Unknown member IDs are refused.
  await refusalOf(() => askRename(roster, "mem_nobody", "sparrow"));

  // Case-only renames of the same agent succeed and preserve the requested casing.
  const same = valueOf(await roster.rename({ member: scout.you.id, name: "Scout" }, context));
  assert.deepEqual([same.id, same.name], [scout.you.id, "Scout"], "preserves requested casing");
});
