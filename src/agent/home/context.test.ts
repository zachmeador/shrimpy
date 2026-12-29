import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { isRefusal } from "../../lib/refusal/index.ts";
import { tempDir } from "../../lib/testing/index.ts";
import { fileAt } from "./browse.ts";
import { contextIn } from "./context.ts";
import { homePaths } from "./layout.ts";
import { readHomeSnapshot } from "./snapshot.ts";

/* The clients' page of context/ shows what the agent reads there, so it has to name the files of the agent's instructions, in their order. */

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

test("the files an agent reads from context/ are named in the order of its instructions, and the rest with why each is skipped", async (t) => {
  const paths = homePaths(join(tempDir(t, "context"), "scout"));
  const written = {
    "tides.md": "High at noon.\n",
    "Boats.md": "Two boats.\n",
    "people/zach.md": "Reads on a phone.\n",
    "people.md": "One person.\n",
    "blank.md": " \n",
    "bytes.md": "a\0b",
    "map.txt": "A map.\n",
    ".tides.md.swp": "High at",
    ".git/HEAD": "ref: refs/heads/main\n",
  };
  for (const [path, text] of Object.entries(written)) write(join(paths.context, path), text);
  mkdirSync(join(paths.context, "later"));
  symlinkSync("gone.md", join(paths.context, "old.md"));
  symlinkSync("gone", join(paths.context, "latest"));
  symlinkSync("loop.md", join(paths.context, "loop.md"));

  const { files, skipped } = await contextIn(paths);
  assert.deepEqual(files, ["context/Boats.md", "context/people.md", "context/people/zach.md", "context/tides.md"]);
  assert.deepEqual(files, (await readHomeSnapshot(paths)).files.map(({ path }) => path));
  assert.deepEqual(skipped, [
    { path: "context/.git", kind: "folder", reason: "hidden" },
    { path: "context/.tides.md.swp", kind: "file", reason: "hidden" },
    { path: "context/blank.md", kind: "file", reason: "empty" },
    { path: "context/bytes.md", kind: "file", reason: "not text" },
    { path: "context/latest", kind: "other", reason: "broken symlink" },
    { path: "context/loop.md", kind: "other", reason: "broken symlink" },
    { path: "context/map.txt", kind: "file", reason: "not Markdown" },
    { path: "context/old.md", kind: "other", reason: "broken symlink" },
  ]);
});

test("a file that a symlink brings into context/ from outside the home is named, since the agent reads it, and its text is refused", async (t) => {
  const paths = homePaths(join(tempDir(t, "context"), "scout"));
  const elsewhere = tempDir(t, "elsewhere");
  write(join(elsewhere, "secret.md"), "Not the home's.\n");
  write(join(elsewhere, "secret.txt"), "Not the home's either.\n");
  mkdirSync(paths.context, { recursive: true });
  symlinkSync(elsewhere, join(paths.context, "away"));

  assert.deepEqual(await contextIn(paths), { files: ["context/away/secret.md"], skipped: [] }, "and nothing the agent skips there is named");
  await assert.rejects(fileAt(paths, "context/away/secret.md", async () => undefined), isRefusal);
});
