import assert from "node:assert/strict";
import { once } from "node:events";
import { connect as connectTcp, type Socket } from "node:net";
import { test, type TestContext } from "node:test";
import { connect } from "node:tls";
import { WebSocket } from "ws";
import { eventually, stopAfter } from "../testing/index.ts";
import { newKey } from "../tls/node.ts";
import { listen, type ListenOptions } from "./node.ts";

/*
 * What a stranger's connection can make a listener hold at an address, where anyone can reach it: a hello far larger
 * than any is never read whole, a connection that never finishes TLS or says its hello is dropped, and only so many
 * connections may wait at once.
 */

const timeout = 10_000;

/** A listener on a port of loopback, which notes every hello it reads, welcomes it and takes its link. */
async function listening(t: TestContext, options: ListenOptions = {}) {
  const read: unknown[] = [];
  const listener = await listen(
    { host: "127.0.0.1", port: 0, key: newKey() },
    (hello) => {
      read.push(hello);
      return { answer: "welcome", take: () => undefined };
    },
    options,
  );
  stopAfter(t, () => listener.close());
  const { port } = listener.place as { port: number };
  return { port, read };
}

/** A WebSocket to the listener on `port`, once it is open, with what it has been sent. */
async function webSocketTo(port: number) {
  const socket = new WebSocket(`wss://127.0.0.1:${String(port)}/`, { rejectUnauthorized: false });
  const answers: string[] = [];
  socket.on("message", (data: Buffer) => answers.push(data.toString()));
  socket.on("error", () => undefined);
  await once(socket, "open");
  return { socket, answers };
}

test("a first frame larger than any hello closes the connection before the listener reads it", { timeout }, async (t) => {
  const { port, read } = await listening(t);
  const { socket, answers } = await webSocketTo(port);

  socket.send(JSON.stringify({ hello: "x".repeat(1024 * 1024) }));
  await once(socket, "close");

  assert.deepEqual(read, []);
  assert.deepEqual(answers, []);
});

/** A connection to the listener on `port` that never starts TLS. */
async function stalledAt(port: number): Promise<Socket> {
  const stalled = connectTcp({ host: "127.0.0.1", port });
  stalled.on("error", () => undefined);
  await once(stalled, "connect");
  return stalled;
}

test("a connection whose TLS or hello never comes is dropped, whether or not it asked for a WebSocket", { timeout }, async (t) => {
  const { port, read } = await listening(t, { helloMs: 300 });
  const { socket } = await webSocketTo(port);
  // Through TLS, and then not a word.
  const silent = connect({ host: "127.0.0.1", port, rejectUnauthorized: false, minVersion: "TLSv1.3" });
  silent.on("error", () => undefined);
  await once(silent, "secureConnect");
  const stalled = await stalledAt(port);

  await Promise.all([once(socket, "close"), once(silent, "close"), once(stalled, "close")]);
  assert.deepEqual(read, []);
});

test("a connection counts as waiting from when it is accepted, TLS handshake and all, until a link takes it", { timeout }, async (t) => {
  const { port } = await listening(t, { helloMs: 5_000 });
  for (const hello of ["first", "second"]) {
    const { socket, answers } = await webSocketTo(port);
    socket.send(JSON.stringify(hello));
    await eventually(() => answers.length, (count) => count === 1, { what: "the link to be taken" });
  }
  const stalled = await Promise.all(Array.from({ length: 63 }, () => stalledAt(port)));
  stopAfter(t, () => {
    for (const each of stalled) each.destroy();
  });

  const last = await webSocketTo(port);
  const turnedAway = new WebSocket(`wss://127.0.0.1:${String(port)}/`, { rejectUnauthorized: false });
  let opened = false;
  turnedAway.on("open", () => (opened = true));
  turnedAway.on("error", () => undefined);
  await new Promise((resolve) => turnedAway.once("close", resolve));
  assert.equal(opened, false, "a 65th is turned away while 63 are still in their TLS handshake");

  for (const each of stalled) each.destroy();
  last.socket.terminate();
  await eventually(
    () => webSocketTo(port).then(() => true, () => false),
    (taken) => taken,
    { what: "a connection to be let through once the waiting ones are gone" },
  );
});
