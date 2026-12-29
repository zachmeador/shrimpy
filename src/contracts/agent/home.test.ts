import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ConfigError } from "../../lib/json-config/index.ts";
import { tempDir } from "../../lib/testing/index.ts";
import { HARNESS_SIGILS, parseModelChoice, parseSigil, PIGMENTS } from "./index.ts";
import { homePaths, initHome, loadHome } from "./node.ts";

const model = { provider: "local", id: "qwen3.8-27b" };

function tempHome(t: TestContext): string {
  return join(tempDir(t, "home"), "scout");
}

/** What a home's agent.json says, with its pigment and its sigil apart, since they are made at random. */
function configOf(file: string): { config: unknown; pigment: unknown; sigil: unknown } {
  const { pigment, sigil, ...config } = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  return { config, pigment, sigil };
}

test("init creates every file and folder, with a sigil and a pigment made at random, and the home loads", (t) => {
  const home = tempHome(t);
  const { paths } = initHome(home, { name: "scout", model });

  const { config, pigment, sigil } = configOf(paths.config);
  assert.deepEqual(config, { name: "scout", model });
  assert.ok(PIGMENTS.some((each) => each === pigment), `${String(pigment)} is a pigment`);
  assert.ok(parseSigil(sigil) !== undefined, "and the sigil is twelve by twelve");
  assert.deepEqual(JSON.parse(readFileSync(paths.models, "utf8")), { providers: {} });
  assert.deepEqual(JSON.parse(readFileSync(paths.auth, "utf8")), {});
  assert.notEqual(readFileSync(paths.soul, "utf8").trim(), "", "and a starter SOUL.md");
  for (const folder of [paths.context, paths.vault, paths.skills, paths.breadcrumbs, paths.runtime]) {
    assert.ok(statSync(folder).isDirectory(), folder);
  }

  const loaded = loadHome(home);
  assert.equal(loaded.name, "scout");
  assert.deepEqual(loaded.model, model);
  assert.equal(loaded.pigment, pigment);
  assert.deepEqual(loaded.sigil, sigil);
  assert.deepEqual(loaded.paths, paths);
});

test("initHome creates a minimal home with the harness sigil for external-harness agents", (t) => {
  const home = tempHome(t);
  const { paths } = initHome(home, { name: "scout", harness: { kind: "claude", permissions: "auto" }, model: { provider: "claude", id: "opus" } });

  const { config, sigil } = configOf(paths.config);
  assert.deepEqual(config, { name: "scout", harness: { kind: "claude", permissions: "auto" }, model: { provider: "claude", id: "opus" } });
  assert.equal(sigil, undefined, "no custom sigil written");
  assert.ok(statSync(paths.workspace).isDirectory() && statSync(paths.runtime).isDirectory());
  for (const missing of [paths.soul, paths.context, paths.vault, paths.skills, paths.breadcrumbs, paths.models, paths.auth]) {
    assert.ok(!existsSync(missing), `${missing} should not be created`);
  }

  const loaded = loadHome(home);
  assert.deepEqual(loaded.harness, { kind: "claude", permissions: "auto", cwd: paths.workspace });
  assert.deepEqual(loaded.sigil, [...HARNESS_SIGILS.claude]);
  writeFileSync(paths.config, JSON.stringify({ name: "scout", harness: { kind: "agy" }, sigil: loaded.sigil, model: { provider: "claude", id: "opus" } }));
  assert.throws(() => loadHome(home), ConfigError, "rejects model provider mismatch");
  writeFileSync(paths.config, JSON.stringify({ name: "scout", harness: { kind: "agy", cwd: "elsewhere" }, sigil: loaded.sigil }));
  const moved = loadHome(home);
  assert.deepEqual([moved.harness?.cwd, moved.sigil], [join(paths.root, "elsewhere"), [...HARNESS_SIGILS.agy]], "ignores custom sigil on external harness");
  assert.ok(moved.leftOut.sigil !== undefined);
});

test("the credential file is private to its owner", { skip: process.platform === "win32" }, (t) => {
  const { paths } = initHome(tempHome(t), { name: "scout", model });
  assert.equal(statSync(paths.auth).mode & 0o777, 0o600);
});

test("init again changes nothing, and only fills in what is missing", (t) => {
  const home = tempHome(t);
  const { paths } = initHome(home, { name: "scout", model });
  writeFileSync(paths.soul, "Be brief.\n");
  writeFileSync(paths.models, '{"providers":{"local":{}}}\n');

  assert.deepEqual(initHome(home, { name: "scout", model }).created, []);
  assert.equal(readFileSync(paths.soul, "utf8"), "Be brief.\n");
  assert.equal(readFileSync(paths.models, "utf8"), '{"providers":{"local":{}}}\n');

  rmSync(paths.vault, { recursive: true });
  rmSync(paths.auth);
  assert.deepEqual(initHome(home, { name: "scout", model }).created, ["vault", "state/pi/auth.json"]);
  assert.equal(readFileSync(paths.soul, "utf8"), "Be brief.\n");
});

test("init does not change an agent that already exists, and refuses a name that cannot be one before it writes anything", (t) => {
  const home = tempHome(t);
  initHome(home, { name: "scout", model });
  const before = readFileSync(homePaths(home).config, "utf8");

  assert.throws(() => initHome(home, { name: "other", model }), /already describes the agent "scout"/);
  assert.equal(readFileSync(homePaths(home).config, "utf8"), before);

  const fresh = tempHome(t);
  assert.throws(() => initHome(fresh, { name: "has space", model }), /must start with a letter or digit/);
  assert.equal(existsSync(fresh), false);
});

test("an agent can be made with no model, and asking again never changes the agent that is there", (t) => {
  const home = tempHome(t);
  const { paths } = initHome(home, { name: "scout" });

  assert.deepEqual(configOf(paths.config).config, { name: "scout" });
  assert.equal(loadHome(home).model, undefined);
  assert.deepEqual(initHome(home, { name: "scout" }).created, []);
  // A model that is asked for is a difference from an agent that names none.
  assert.throws(() => initHome(home, { name: "scout", model }), /already describes the agent "scout" with no model/);

  // An agent that names one is the same agent when none is asked for.
  const named = tempHome(t);
  initHome(named, { name: "scout", model });
  const before = readFileSync(homePaths(named).config, "utf8");
  assert.deepEqual(initHome(named, { name: "scout" }).created, []);
  assert.equal(readFileSync(homePaths(named).config, "utf8"), before);
});

test("agent.json is checked, and a bad value is refused with the file and the key that is wrong", (t) => {
  const home = tempHome(t);
  const { paths } = initHome(home, { name: "scout", model });
  const refusedFor = (key: string) => (error: Error) =>
    error instanceof ConfigError && error.message.includes(paths.config) && error.message.includes(key);

  writeFileSync(paths.config, JSON.stringify({ name: "scout", model, color: "teal" }));
  assert.throws(() => loadHome(home), refusedFor("color"));

  writeFileSync(paths.config, JSON.stringify({ name: "scout", model: { provider: "local" } }));
  assert.throws(() => loadHome(home), refusedFor("model.id"));

  writeFileSync(paths.config, JSON.stringify({ name: "scout", pigment: "teal" }));
  assert.throws(() => loadHome(home), refusedFor("pigment"));

  writeFileSync(paths.config, JSON.stringify({ name: "scout", effort: "hardest" }));
  assert.throws(() => loadHome(home), refusedFor("effort"));

  for (const [name, value] of [["GIT-AUTHOR", "scout"], ["PORT", 8080], ["PATH", "/opt/tools"]] as const) {
    writeFileSync(paths.config, JSON.stringify({ name: "scout", env: { [name]: value } }));
    assert.throws(() => loadHome(home), refusedFor(`env.${name}`));
  }
});

test("a sigil or wake settings that don't check out are left out on their own, and the rest of agent.json loads", (t) => {
  const home = tempHome(t);
  const { paths } = initHome(home, { name: "scout", model });

  writeFileSync(paths.config, JSON.stringify({ name: "scout", model, sigil: ["#.#"], wake: { ops: "loud" } }));
  const loaded = loadHome(home);
  assert.deepEqual([loaded.name, loaded.model, loaded.sigil, loaded.wake], ["scout", model, undefined, undefined]);
  assert.deepEqual(Object.keys(loaded.leftOut).sort(), ["sigil", "wake"]);
});

test("a model is written provider/id, and the ID may contain slashes", () => {
  assert.deepEqual(parseModelChoice("local/qwen3.8-27b"), model);
  assert.deepEqual(parseModelChoice("openrouter/anthropic/claude-sonnet-4-5"), {
    provider: "openrouter",
    id: "anthropic/claude-sonnet-4-5",
  });
  for (const bad of ["qwen", "/qwen", "local/"]) assert.throws(() => parseModelChoice(bad), /should be provider\/id/, bad);
});
