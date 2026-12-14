import assert from "node:assert/strict";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { initHome, saveMembership } from "../contracts/agent/node.ts";
import { type Address, type Entry, Roster } from "../contracts/gateway/index.ts";
import { newToken, sayHello } from "../contracts/gateway/node.ts";
import { startTestGateway } from "../contracts/gateway/testing/index.ts";
import { listen } from "../lib/link/node.ts";
import { stopAfter, tempDir, until } from "../lib/testing/index.ts";
import { fingerprintOf, newKey } from "../lib/tls/node.ts";
import { SCOUT, startAgentChild, startAgentRig, startChatServer } from "./testing/index.ts";
import { talkTo, valueOf } from "../contracts/chat/testing/index.ts";

/*
 * An agent apart from the gateway, with the real gateway and chat server in processes of their own, and the agent
 * linking to the gateway's entry on an address with its token, as one under another user or on another machine does.
 */

const timeout = 30_000;
const context = BACKGROUND_CONTEXT;

test("an agent apart joins with an invitation, and links in with its token and the gateway's key, again later", { timeout }, async (t) => {
  const gateway = await startTestGateway(t, { listen: [{ host: "127.0.0.1", port: 0 }] });
  const [address] = gateway.listening.listen;
  assert.ok(address);
  const chat = await startChatServer(t);
  const person = await gateway.connect();
  const roster = await person.host.get(Roster, {}, context);
  const { code, fingerprint } = valueOf(await roster.invite({ name: SCOUT }, context));
  const home = tempDir(t, "agent");
  initHome(home, { name: SCOUT });
  // The agent joins with the hello `shrimpy join` says, and its home keeps who it is, where its gateway is and its key.
  const token = newToken();
  const entry: Entry = { ...address, fingerprint };
  const joined = await sayHello(entry, { kind: "join", name: SCOUT, token, code });
  joined.linked.drop();
  const scout = joined.welcome.you;
  assert.ok(scout !== null);
  saveMembership(home, { token, memberId: scout.id, gateway: entry });

  const rig = await startAgentRig(t, { home, chat, join: { apart: entry } });
  assert.equal((await rig.receiptOn(await rig.say("are you there"))).status, "answered");
  // The agent's link is its token's way in, which the roster lists for it, and it is reachable.
  await until(() => roster.members.value.some((member) => member.id === scout.id && member.reachable), "scout to be reachable");
  assert.ok(roster.ways.value.some((way) => way.member === scout.id && way.kind === "token"));

  // The gateway goes away, and something else takes its address with a key of its own. The agent says hello to it no
  // more than it would to a stranger, so no token reaches it, and says what key it found there.
  await gateway.outage();
  const other = newKey();
  const hellos: unknown[] = [];
  const impostor = await listen({ ...address, key: other }, (hello) => {
    hellos.push(hello);
    return { answer: null };
  });
  stopAfter(t, () => impostor.close());
  await until(
    () => rig.reports.some((report) => (report as Error).message.includes(fingerprintOf(other))),
    "the agent to say what key it found at its gateway's address",
  );
  assert.deepEqual(hellos, [], "and nothing was said to it");

  // The gateway comes back on the same data, so with the same key: the agent links in again by itself, as the same member.
  await impostor.close();
  await gateway.recover();
  const receipt = await rig.receiptOn(await rig.say("and now"), 15_000);
  assert.equal(receipt.status, "answered");
  assert.equal(receipt.memberId, scout.id);
  assert.equal((await rig.replies()).length, 2);
});

async function losingGoodbyes(t: TestContext, gateway: Address): Promise<Address> {
  const sockets = new Set<Socket>();
  const keep = (socket: Socket): Socket => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.once("close", () => sockets.delete(socket));
    return socket;
  };
  const server = createServer((agentEnd) => {
    keep(agentEnd);
    const gatewayEnd = keep(connect(gateway.port, gateway.host));
    agentEnd.pipe(gatewayEnd, { end: false });
    gatewayEnd.pipe(agentEnd);
    agentEnd.once("close", () => {
      gatewayEnd.unpipe(agentEnd);
      gatewayEnd.resume();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stopAfter(t, async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return { host: "127.0.0.1", port: (server.address() as AddressInfo).port };
}

test("an agent apart that starts again is let in at once, though the gateway never heard its old link close", { timeout: 60_000 }, async (t) => {
  const gateway = await startTestGateway(t, { listen: [{ host: "127.0.0.1", port: 0 }] });
  const [address] = gateway.listening.listen;
  assert.ok(address);
  await startChatServer(t);
  const person = await gateway.connect();
  const roster = await person.host.get(Roster, {}, context);
  const { code, fingerprint } = valueOf(await roster.invite({ name: SCOUT }, context));
  const home = tempDir(t, "agent");
  initHome(home, { name: SCOUT });
  const token = newToken();
  const joined = await sayHello({ ...address, fingerprint }, { kind: "join", name: SCOUT, token, code });
  joined.linked.drop();
  const scout = joined.welcome.you;
  assert.ok(scout !== null);
  saveMembership(home, { token, memberId: scout.id, gateway: { ...(await losingGoodbyes(t, address)), fingerprint } });

  const first = await startAgentChild(t, home, "chat", 400);
  const talk = await talkTo(t, SCOUT);
  assert.equal((await talk.receiptOn(await talk.say("are you there"))).status, "answered");

  await first.kill("SIGKILL");
  await startAgentChild(t, home, "chat", 400);
  const receipt = await talk.receiptOn(await talk.say("and now"), 10_000);
  assert.equal(receipt.status, "answered");
});
