import assert from "node:assert/strict";
import { closeSync, ftruncateSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MAX_IMAGE_BYTES, MAX_PREVIEW_BYTES } from "../contracts/agent/index.ts";
import { pictureOf } from "../lib/pictures/index.ts";
import { isRefusal } from "../lib/refusal/index.ts";
import { aNoisyPng, startAgentRig } from "./testing/index.ts";
import { homePaths } from "./home/index.ts";

const timeout = 60_000;

/*
 * The file view's promise, through the contract a client calls: a picture of the home over the image limit opens as
 * a smaller copy of itself and gets a thumbnail, and a file over the preview limit is refused, for both.
 */

test("a file of the home over the image limit opens as a smaller copy and gets a thumbnail, and one over the preview limit is refused", { timeout }, async (t) => {
  const rig = await startAgentRig(t);
  const paths = homePaths(rig.home);
  mkdirSync(paths.vault, { recursive: true });
  writeFileSync(join(paths.vault, "large.png"), aNoisyPng(2400, 1500));
  const fd = openSync(join(paths.vault, "huge.png"), "w");
  ftruncateSync(fd, MAX_PREVIEW_BYTES + 1);
  closeSync(fd);
  const connection = await rig.connect();

  const file = await connection.file("vault/large.png");
  assert.ok(file.kind === "image" && ["image/png", "image/jpeg"].includes(file.mediaType), "the large picture opens as a PNG or a JPEG");
  const shown = Buffer.from(file.data, "base64");
  assert.ok(shown.length < MAX_IMAGE_BYTES, "as a smaller copy of itself");
  const seen = pictureOf(shown);
  assert.ok(seen !== undefined && seen.width <= 2000 && seen.height <= 2000 && seen.width > 320, "made as a model is shown it, not as a thumbnail");
  const thumbnail = await connection.thumbnail("vault/large.png");
  assert.deepEqual(pictureOf(Buffer.from(thumbnail.data, "base64")), { mediaType: thumbnail.mediaType, width: 320, height: 200 }, "and it gets a thumbnail");
  await assert.rejects(connection.file("vault/huge.png"), isRefusal, "and the one over the preview limit is refused, for the file");
  await assert.rejects(connection.thumbnail("vault/huge.png"), isRefusal, "and for the thumbnail");
});
