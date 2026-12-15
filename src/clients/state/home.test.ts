import assert from "node:assert/strict";
import { test } from "node:test";
import type { HomeFound, HomePicture } from "../../contracts/agent/index.ts";
import { until } from "../../lib/testing/index.ts";
import { servingHome, startRig } from "./testing/index.ts";

const timeout = 30_000;

interface Asked<T> {
  words: string;
  signal: AbortSignal | undefined;
  answer: (value: T) => void;
}

function asking<T>(): { asked: Asked<T>[]; ask: (words: string, signal: AbortSignal | undefined) => Promise<T> } {
  const asked: Asked<T>[] = [];
  const ask = (words: string, signal: AbortSignal | undefined): Promise<T> =>
    new Promise((answer, fail) => {
      asked.push({ words, signal, answer });
      signal?.addEventListener("abort", () => fail(new Error("Stopped by whoever asked.")), { once: true });
    });
  return { asked, ask };
}

test("a thumbnail under way when another agent's list opens is stopped, and made afresh once the list is back", { timeout }, async (t) => {
  const { asked, ask } = asking<HomePicture>();
  const rig = await startRig(t, { agents: ["scout", "mechanic"], serving: { scout: servingHome({ thumbnail: ask }) } });
  const scout = await rig.member("scout");
  const mechanic = await rig.member("mechanic");
  rig.state.selectAgent(scout.id);
  await rig.until((model) => model.agents[scout.id]?.link.state === "up", "scout to be reached");

  rig.state.readThumbnail("cat.png");
  await until(() => asked.length === 1, "scout to be asked for the thumbnail");
  rig.state.selectAgent(mechanic.id);
  rig.state.selectAgent(scout.id);
  rig.state.readThumbnail("cat.png");
  await until(() => asked.length === 2, "scout to be asked for the thumbnail again");
  assert.equal(asked[0]?.signal?.aborted, true, "the first was stopped when mechanic's list opened");
  const picture = { mediaType: "image/png", data: "iVBORw0KGgo=" };
  asked[1]?.answer(picture);
  const made = await rig.until((model) => model.home.thumbnails["cat.png"] !== undefined, "the thumbnail");
  assert.deepEqual(made.home.thumbnails["cat.png"], { value: picture });
});

test("a find in an agent's home that newer words replace is stopped at the agent, and what the newer words find is kept", { timeout }, async (t) => {
  const { asked, ask } = asking<HomeFound>();
  const rig = await startRig(t, { serving: { scout: servingHome({ find: ask }) } });
  const scout = await rig.member("scout");
  await rig.until((model) => model.open.list?.id === scout.id && model.agents[scout.id]?.link.state === "up", "scout's list, with scout reached");

  rig.state.findInHome("backup");
  await until(() => asked.length === 1, "scout to be asked to find backup");
  rig.state.findInHome("backup disk");
  await until(() => asked[1]?.words === "backup disk", "scout to be asked to find backup disk");
  assert.equal(asked[0]?.signal?.aborted, true, "the find of backup was stopped");
  const found = { lines: [{ path: "notes/backup.md", line: 3, text: "the backup disk is full" }], cut: false };
  asked[1]?.answer(found);
  const kept = await rig.until((model) => model.home.found?.read !== undefined, "what was found");
  assert.deepEqual(kept.home.found, { query: "backup disk", read: { value: found } });
});
