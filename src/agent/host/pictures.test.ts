import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "../../lib/testing/index.ts";
import { aPng } from "../testing/index.ts";
import { openPictures } from "./pictures.durable.ts";

test("a picture the processor fails on is shown as the line that says it can't be, and showing it doesn't reject", async (t) => {
  const home = tempDir(t, "home");
  writeFileSync(join(home, "board.png"), aPng(40, 30));
  const pictures = openPictures(home, { prepare: () => Promise.reject(new Error("The image worker exited with code 1")) });
  const shown = await pictures.show({ id: "att_1", name: "board.png", mediaType: "image/png", size: 96, picture: true, path: "board.png" });
  assert.ok(shown.type === "text" && shown.text.includes("board.png"), "the line names the picture in its place");
});
