import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { SharedSkill, SkillPiece } from "../../contracts/gateway/index.ts";
import { eventually, tempDir } from "../../lib/testing/index.ts";
import { type HomePaths, homePaths } from "./layout.ts";
import { keepSharedSkillsCopy } from "./shared-skills.ts";
import { keepWorkspaceCopy, workspaceCopier } from "./workspace.ts";

test("syncing a cache deletes symlinks without touching their targets or writing through them", async (t) => {
  const paths = homePaths(join(tempDir(t, "copies"), "scout"));
  const outside = tempDir(t, "outside");
  writeFileSync(join(outside, "sample.txt"), "Not the agent's.\n");
  writeFileSync(join(outside, "notes.md"), "Not the agent's either.\n");
  mkdirSync(join(paths.sharedSkills, "old"), { recursive: true });
  symlinkSync(outside, join(paths.sharedSkills, "old", "linked"));
  // A symlink inside the cache at the target path of a synced skill directory.
  symlinkSync(outside, join(paths.sharedSkills, "garden"));
  mkdirSync(paths.workspaceContext, { recursive: true });
  symlinkSync(outside, join(paths.workspaceContext, "linked"));

  const marker = "---\ndescription: Use when the garden needs water.\n---\n";
  const file = { path: "SKILL.md", size: marker.length, digest: createHash("sha256").update(marker).digest("hex"), executable: false };
  const read = async ({ offset, length }: SkillPiece): Promise<Uint8Array> => Buffer.from(marker).subarray(offset, offset + length);
  await keepSharedSkillsCopy(paths, [{ folder: "garden", files: [file] }], read, new AbortController().signal, new Map());
  await keepWorkspaceCopy(paths, []);

  assert.deepEqual(readdirSync(outside).toSorted(), ["notes.md", "sample.txt"], "symlink targets are untouched");
  assert.ok(lstatSync(join(paths.sharedSkills, "garden")).isDirectory(), "skill is written to a real directory in the cache");
  assert.equal(readFileSync(join(paths.sharedSkills, "garden", "SKILL.md"), "utf8"), marker);
  assert.deepEqual(readdirSync(paths.sharedSkills), ["garden"]);
  assert.equal(existsSync(join(paths.workspaceContext, "linked")), false);
});

/** Build a shared skill entry containing only `SKILL.md` and return its bytes. */
function markerSkill(folder: string): { skill: SharedSkill; bytes: Buffer } {
  const bytes = Buffer.from(`---\ndescription: Use for ${folder}.\n---\n`);
  return { skill: { folder, files: [{ path: "SKILL.md", size: bytes.length, digest: createHash("sha256").update(bytes).digest("hex"), executable: false }] }, bytes };
}

/** Start a workspace copier for `paths`, recording cached skill folders on each change and any logged errors. */
function copierFor(t: TestContext, paths: HomePaths) {
  const seen: string[][] = [];
  const errors: string[] = [];
  const copier = workspaceCopier(paths, {
    changed: async () => seen.push(readdirSync(paths.sharedSkills).filter((name) => existsSync(join(paths.sharedSkills, name, "SKILL.md")))),
    onError: (error) => errors.push(error.message),
  });
  t.after(() => copier.close());
  return { copier, seen, errors };
}

/** Wait until the last change callback observed `folders` in the shared skills cache. */
const toldOf = (seen: string[][], folders: string[]): Promise<unknown> =>
  eventually(() => seen.at(-1), (last) => JSON.stringify(last) === JSON.stringify(folders), { what: `change notification with ${folders.join(", ")}` });

test("a skill that fails to sync does not block later skills and retries until it succeeds", async (t) => {
  const paths = homePaths(join(tempDir(t, "copies"), "scout"));
  const alpha = markerSkill("alpha");
  const zebra = markerSkill("zebra");
  let refusals = 1;
  const read = async ({ folder, offset, length }: SkillPiece): Promise<Uint8Array> => {
    if (folder === "alpha" && refusals-- > 0) throw new Error("EACCES: permission denied");
    return (folder === "alpha" ? alpha : zebra).bytes.subarray(offset, offset + length);
  };
  const { copier, seen, errors } = copierFor(t, paths);

  copier.skills([alpha.skill, zebra.skill], read);
  await toldOf(seen, ["alpha", "zebra"]);
  assert.deepEqual(seen, [["zebra"], ["alpha", "zebra"]], "zebra syncs despite alpha failing, then alpha retries without a new skill list");
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? "", /alpha: EACCES/);
});

test("an unclearable skill directory does not block syncing the next skill", { skip: process.getuid?.() === 0 }, async (t) => {
  const paths = homePaths(join(tempDir(t, "copies"), "scout"));
  const alpha = markerSkill("alpha");
  const zebra = markerSkill("zebra");
  const stuck = join(paths.sharedSkills, "alpha");
  mkdirSync(stuck, { recursive: true });
  writeFileSync(join(stuck, "SKILL.md"), alpha.bytes);
  writeFileSync(join(stuck, "obsolete.txt"), "Gone from the list.\n");
  chmodSync(stuck, 0o500);
  t.after(() => existsSync(stuck) && chmodSync(stuck, 0o700));
  const read = async ({ folder, offset, length }: SkillPiece): Promise<Uint8Array> => (folder === "alpha" ? alpha : zebra).bytes.subarray(offset, offset + length);
  const { copier, seen, errors } = copierFor(t, paths);

  copier.skills([alpha.skill, zebra.skill], read);
  await toldOf(seen, ["alpha", "zebra"]);
  assert.match(errors[0] ?? "", /alpha: EACCES/);
  chmodSync(stuck, 0o700);
  await eventually(() => existsSync(join(stuck, "obsolete.txt")), (there) => !there, { what: "obsolete file to be removed once directory is writable" });
});

test("a newer skill list aborts an in-flight sync without notifying the agent of the stale list", async (t) => {
  const paths = homePaths(join(tempDir(t, "copies"), "scout"));
  const slow = markerSkill("slow");
  const quick = markerSkill("quick");
  const { copier, seen, errors } = copierFor(t, paths);
  const read = async ({ folder, offset, length }: SkillPiece): Promise<Uint8Array> => {
    // Deliver a newer skill list while the previous list's SKILL.md is being read.
    if (folder === "slow") copier.skills([quick.skill], read);
    return (folder === "slow" ? slow : quick).bytes.subarray(offset, offset + length);
  };

  copier.skills([slow.skill], read);
  await toldOf(seen, ["quick"]);
  assert.deepEqual(seen, [["quick"]]);
  assert.deepEqual(readdirSync(paths.sharedSkills), ["quick"]);
  assert.deepEqual(errors, []);
});

/** Seed a cached shared skill in `paths` with `SKILL.md` and `scripts` script files, returning its descriptor and file reader. */
function copiedSkill(paths: HomePaths, folder: string, scripts: number): { skill: SharedSkill; bytesOf: (path: string) => Buffer } {
  const texts = new Map([["SKILL.md", markerSkill(folder).bytes]]);
  for (let n = 0; n < scripts; n++) texts.set(`water-${String(n)}.sh`, Buffer.from(`echo ${String(n)}\n`));
  mkdirSync(join(paths.sharedSkills, folder), { recursive: true });
  for (const [path, bytes] of texts) writeFileSync(join(paths.sharedSkills, folder, path), bytes, { mode: 0o600 });
  const files = [...texts].map(([path, bytes]) => ({ path, size: bytes.length, digest: createHash("sha256").update(bytes).digest("hex"), executable: false }));
  return { skill: { folder, files }, bytesOf: (path) => texts.get(path) ?? Buffer.alloc(0) };
}

test("superseding a skill list immediately avoids deleting cached files and re-downloading them", async (t) => {
  const paths = homePaths(join(tempDir(t, "copies"), "scout"));
  const { skill } = copiedSkill(paths, "zebra", 1);
  const { copier, seen, errors } = copierFor(t, paths);
  const read = async (): Promise<Uint8Array> => {
    throw new Error("EACCES: permission denied");
  };

  for (const dropping of [[], [{ ...skill, files: skill.files.filter(({ path }) => path === "SKILL.md") }]]) {
    seen.length = 0;
    copier.skills(dropping, read);
    copier.skills([skill], read);
    await eventually(() => seen.length, (told) => told > 0, { what: "change notification" });
    assert.deepEqual(seen, [["zebra"]]);
    assert.deepEqual(readdirSync(join(paths.sharedSkills, "zebra")).toSorted(), ["SKILL.md", "water-0.sh"]);
    assert.deepEqual(errors, []);
  }
});

test("a newer skill list aborts in-progress cache cleanup between files", async (t) => {
  const paths = homePaths(join(tempDir(t, "copies"), "scout"));
  const { skill, bytesOf } = copiedSkill(paths, "zebra", 300);
  const { copier, seen } = copierFor(t, paths);
  const reads = new Set<string>();
  const read = async ({ path, offset, length }: SkillPiece): Promise<Uint8Array> => {
    reads.add(path);
    return bytesOf(path).subarray(offset, offset + length);
  };

  copier.skills([], read);
  while (readdirSync(join(paths.sharedSkills, "zebra")).length === skill.files.length) await setImmediate();
  copier.skills([skill], read);
  await toldOf(seen, ["zebra"]);
  assert.equal(readdirSync(join(paths.sharedSkills, "zebra")).length, skill.files.length);
  assert.ok(reads.size < 100, `only files deleted before the new list arrived are re-downloaded, got ${String(reads.size)}`);
});
