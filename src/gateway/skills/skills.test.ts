import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { SKILL_PIECE_BYTES } from "../../contracts/gateway/index.ts";
import { eventually, tempDir } from "../../lib/testing/index.ts";
import { hostSharedSkills, skillsFor } from "./index.ts";

/** Create a temporary `skills/` directory and a helper to write files with optional modes. */
function newFolder(t: TestContext) {
  const folder = join(tempDir(t, "shared-skills"), "skills");
  const write = (path: string, content: string | Uint8Array, mode = 0o644): string => {
    const file = join(folder, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    chmodSync(file, mode);
    return file;
  };
  return { folder, write };
}

const skill = (...lines: string[]): string => ["---", "description: Use when the garden needs care.", ...lines, "---", "# Steps", ""].join("\n");

const digestOf = (content: string | Uint8Array): string => createHash("sha256").update(content).digest("hex");

/** Host shared skills from `folder` against a mock roster, recording any logged errors. */
async function host(t: TestContext, folder: string, agents: string[] = ["scout", "SCREAMO", "nervous-bob"]) {
  const said: string[] = [];
  const hosted = await hostSharedSkills(folder, { agents: () => agents, onChange: () => undefined, onError: (error) => void said.push(error.message) });
  t.after(() => hosted.close());
  const folders = (agent: string): string[] => skillsFor(hosted.skills(), agent).map((each) => each.folder);
  return { hosted, said, folders };
}

/** Extract the leading file path from each logged warning. */
const named = (said: readonly string[]): string[] => said.map((sentence) => sentence.slice(0, sentence.search(/:? /))).toSorted();

test("shared skills target all agents by default and respect include-agents / exclude-agents", async (t) => {
  const { folder, write } = newFolder(t);
  write("garden/SKILL.md", skill());
  write("quiet/SKILL.md", skill("include-agents: screamo, nervous-bob"));
  write("loud/SKILL.md", skill('exclude-agents: ["SCREAMO"]'));
  write("emptied/SKILL.md", skill("include-agents: []"));
  write("cleared/SKILL.md", skill("include-agents:"));
  const both = write("both/SKILL.md", skill("include-agents: scout", "exclude-agents: SCREAMO"));
  write("notes/readme.md", "Not a skill: it has no SKILL.md.\n");

  const { folders, said } = await host(t, folder);
  assert.deepEqual(folders("scout"), ["garden", "loud"], "empty include-agents matches no agents");
  assert.deepEqual(folders("SCREAMO"), ["garden", "quiet"], "agent name matching is case-insensitive");
  assert.deepEqual(folders("nervous-bob"), ["garden", "loud", "quiet"]);
  assert.deepEqual(named(said), [both], "skill with both include-agents and exclude-agents is skipped and logged");
});

test("lists all non-hidden skill files with digests and executable bits, and reads files in chunks", async (t) => {
  const { folder, write } = newFolder(t);
  const marker = skill();
  const script = "#!/bin/sh\necho water\n";
  const picture = randomBytes(2 * SKILL_PIECE_BYTES + 100);
  picture[0] = 0;
  write("garden/SKILL.md", marker);
  write("garden/scripts/water.sh", script, 0o755);
  write("garden/picture.png", picture);
  write("garden/.draft.md", "Hidden, so not listed.\n");

  const { hosted, said } = await host(t, folder);
  const [garden] = hosted.skills();
  assert.ok(garden !== undefined);
  assert.deepEqual(garden.files, [
    { path: "SKILL.md", size: marker.length, digest: digestOf(marker), executable: false },
    { path: "picture.png", size: picture.byteLength, digest: digestOf(picture), executable: false },
    { path: "scripts/water.sh", size: script.length, digest: digestOf(script), executable: true },
  ]);
  assert.deepEqual(said, []);

  const read = (offset: number, length: number) => hosted.read(garden, { folder: "garden", path: "picture.png", offset, length });
  assert.deepEqual(await read(10, 5), picture.subarray(10, 15));
  assert.equal((await read(0, picture.byteLength)).byteLength, SKILL_PIECE_BYTES, "chunk size is capped at SKILL_PIECE_BYTES");
  assert.deepEqual(await read(2 * SKILL_PIECE_BYTES, SKILL_PIECE_BYTES), picture.subarray(2 * SKILL_PIECE_BYTES), "final chunk returns remaining bytes at EOF");
  assert.equal((await read(picture.byteLength, 10)).byteLength, 0, "reads past EOF return empty bytes");
});

test("skips skills with unreadable or binary SKILL.md", async (t) => {
  const { folder, write } = newFolder(t);
  const binary = write("binary/SKILL.md", `${skill("include-agents: scout")}\0`);
  write("binary/water.sh", "#!/bin/sh\n", 0o755);
  const shut = write("shut/SKILL.md", skill("include-agents: scout"));
  write("shut/water.sh", "#!/bin/sh\n", 0o755);
  const root = process.getuid?.() === 0;
  if (!root) chmodSync(shut, 0o000);

  const { folders, said } = await host(t, folder);
  for (const agent of ["scout", "SCREAMO"]) assert.deepEqual(folders(agent), root ? ["shut"] : []);
  assert.deepEqual(named(said), root ? [binary] : [binary, shut], "each skipped skill is logged");
});

test("logs unknown agent names once until the roster changes", async (t) => {
  const { folder, write } = newFolder(t);
  const file = write("garden/SKILL.md", skill("include-agents: scout, scuot"));
  const agents = ["scout"];
  const { hosted, said } = await host(t, folder, agents);
  const [sentence = ""] = said;
  assert.deepEqual([said.length, sentence.startsWith(file), sentence.includes('"scuot"')], [1, true, true]);
  hosted.rosterChanged();
  assert.deepEqual(said, [sentence], "does not repeat identical warning on roster refresh");
  agents.push("scuot");
  hosted.rosterChanged();
  assert.deepEqual(said, [sentence]);
});

test("retains last valid snapshot when a skill file becomes unreadable", { skip: process.getuid?.() === 0, timeout: 30_000 }, async (t) => {
  const { folder, write } = newFolder(t);
  write("garden/SKILL.md", skill());
  const script = write("garden/water.sh", "#!/bin/sh\necho water\n", 0o755);
  const { hosted, said } = await host(t, folder);
  const before = hosted.skills();

  chmodSync(script, 0o000);
  await eventually(() => said, (now) => now.some((sentence) => sentence.startsWith(script)), { what: "warning for unreadable skill file" });
  assert.equal(said.length, 1);
  assert.deepEqual(hosted.skills(), before);
});

test("drops retained skill snapshot when SKILL.md targeting changes while another file is unreadable", { skip: process.getuid?.() === 0, timeout: 30_000 }, async (t) => {
  const { folder, write } = newFolder(t);
  write("garden/SKILL.md", skill("include-agents: scout"));
  const script = write("garden/water.sh", "#!/bin/sh\necho water\n", 0o755);
  const { said, folders } = await host(t, folder);
  assert.deepEqual(folders("scout"), ["garden"]);

  chmodSync(script, 0o000);
  write("garden/SKILL.md", skill("include-agents: []"));
  await eventually(() => folders("scout"), (now) => now.length === 0, { what: "scout to lose access after include-agents is cleared" });
  assert.ok(said.some((sentence) => sentence.startsWith(script)));
});
