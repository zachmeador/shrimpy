import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import { pictureOf } from "../../lib/pictures/index.ts";
import { isRefusal } from "../../lib/refusal/index.ts";
import { tempDir } from "../../lib/testing/index.ts";
import { homePaths, thumbnailAt } from "../home/index.ts";
import { aPng } from "../testing/index.ts";
import { openPictures } from "./pictures.durable.ts";

test("a picture the processor fails on is shown as the line that says it can't be, and showing it doesn't reject", async (t) => {
  const home = tempDir(t, "home");
  writeFileSync(join(home, "board.png"), aPng(40, 30));
  const pictures = openPictures(home, { prepare: () => Promise.reject(new Error("The image worker exited with code 1")) });
  const shown = await pictures.show({ id: "att_1", name: "board.png", mediaType: "image/png", size: 96, picture: true, path: "board.png" });
  assert.ok(shown.type === "text" && shown.text.includes("board.png"), "the line names the picture in its place");
});

test("a thumbnail fits a picture of the home within 320 by 320 as a PNG or a JPEG, and what isn't a picture has none", async (t) => {
  const paths = homePaths(join(tempDir(t, "home"), "scout"));
  mkdirSync(paths.vault, { recursive: true });
  writeFileSync(join(paths.vault, "wide.png"), aPng(1200, 800));
  writeFileSync(join(paths.vault, "dot.gif"), Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64"));
  writeFileSync(join(paths.vault, "photo.avif"), Buffer.from("\0\0\0\x14ftypavif\0\0\0\0avif", "latin1"));
  writeFileSync(join(paths.vault, "plan.md"), "# Plan\n");
  const pictures = openPictures(paths.root, await createNodePhotonImages({ worker: false }));
  const thumbnail = (path: string) => thumbnailAt(paths, path, (bytes, mediaType) => pictures.thumbnail(bytes, mediaType));

  for (const [path, width, height] of [["vault/wide.png", 320, 213], ["vault/dot.gif", 1, 1]] as const) {
    const made = await thumbnail(path);
    assert.ok(["image/png", "image/jpeg"].includes(made.mediaType), path);
    assert.deepEqual(pictureOf(Buffer.from(made.data, "base64")), { mediaType: made.mediaType, width, height }, path);
  }
  for (const path of ["vault/plan.md", "vault/photo.avif", "vault", "state/member.json", "../wide.png"]) {
    await assert.rejects(thumbnail(path), isRefusal, path);
  }
});
