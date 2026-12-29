import assert from "node:assert/strict";
import { test } from "node:test";
import { speakingAs } from "../../contracts/chat/testing/index.ts";
import { stopAfter, until } from "../../lib/testing/index.ts";
import type { Admissions } from "./admissions.ts";
import { readFeed } from "./feed.ts";
import { startChatRig } from "./testing/index.ts";

const timeout = 20_000;

/** Admissions that keep nothing but what was taken up, for an agent whose place in the feed is `at`. */
function admitting(at: number) {
  const admitted: string[] = [];
  const admissions: Admissions = {
    cursor: () => Promise.resolve(at),
    readingStore: () => Promise.resolve(false),
    setCursor: () => Promise.resolve(),
    admit: (draft) => {
      admitted.push(draft.event.id);
      return Promise.resolve();
    },
    isBusy: () => Promise.resolve(false),
    hear: () => Promise.resolve(false),
    heardSeqs: () => Promise.resolve([]),
    watches: () => Promise.resolve([]),
    settleWatch: () => Promise.resolve(),
    looked: () => Promise.resolve(undefined),
    stopWork: () => Promise.resolve(),
    modelOf: () => Promise.reject(new Error("No model here.")),
    useModel: () => Promise.reject(new Error("No model here.")),
    fixedModel: () => undefined,
    effortOf: () => Promise.reject(new Error("No effort here.")),
    useEffort: () => Promise.reject(new Error("No effort here.")),
  };
  return { admissions, admitted };
}

test("a message that comes while chat answers that there is nothing new, after the agent left the room it last heard from, is taken up at once", { timeout }, async (t) => {
  const rig = await startChatRig(t);
  const person = await speakingAs(t, await rig.chat.person());
  const room = await person.createRoom("Ops", [rig.partner.id]);
  const [main] = await person.threads(room.id);
  assert.ok(main);
  const last = await person.post(main.id, "Is the disk full?");
  await until(() => rig.link.current()?.chat.head() === last.seq, "the room's message to reach scout's feed");
  await person.removeMembers(room.id, [rig.partner.id]);

  const { admissions, admitted } = admitting(last.seq - 1);
  const held = rig.faults.holdNextEvents();
  const stop = new AbortController();
  const reading = readFeed({
    link: rig.link,
    admissions,
    files: { whereIs: () => undefined, keep: () => assert.fail("no files are sent here") },
    wakeIn: () => "people",
    onError: (error) => rig.errors.push(error),
    stop: stop.signal,
  });
  stopAfter(t, async () => {
    stop.abort();
    await reading;
  });

  await held.answered;
  const asked = await rig.say("Are you there?");
  await until(() => rig.link.current()?.chat.head() === asked.seq, "the DM's message to move scout's head");
  held.release();

  await until(() => admitted.length === 1, "the DM's message to be taken up");
  assert.deepEqual(admitted, [asked.event]);
  assert.deepEqual(rig.errors, []);
});
