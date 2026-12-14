import assert from "node:assert/strict";
import { test } from "node:test";
import { chatTools } from "../chat-tools/durable.ts";
import type { HomeSnapshot } from "../home/index.ts";
import { processTools } from "../processes/durable.ts";
import { triggerTool } from "../triggers/durable.ts";
import { baseInstructions } from "./base.ts";
import { renderSections } from "./sections.ts";

const agent = { name: "scout", home: "/agents/scout" };

const empty: HomeSnapshot = { soul: undefined, workspace: [], files: [], skills: [], leftOut: [] };

const full: HomeSnapshot = {
  soul: "\n# SOUL\n\nBe brief.\n\n",
  workspace: [{ path: "/home/zach/shrimpy/context/people.md", text: "Alex owns the release.\n" }],
  files: [
    { path: "context/user.md", text: "Zach likes short answers.\n" },
    { path: 'context/"quoted".md', text: "  indented\n" },
  ],
  skills: [
    { name: "review", description: "Review a diff for bugs.", file: "/agents/scout/skills/review/SKILL.md" },
    { name: "ship-it", description: "Ship a build.", file: "/agents/scout/skills/deploy/SKILL.md" },
  ],
  leftOut: [{ file: "skills/broken/SKILL.md", reason: "its front matter has no description" }],
};

test("the sections come in a fixed order, each in a tag of its own, and a file path cannot break out of its tag", () => {
  const sections = renderSections(agent, full);

  assert.deepEqual(
    sections.map((section) => section.key),
    ["shrimpy", "workspace", "soul", "context", "skills"],
  );
  assert.ok(sections.every((section) => section.text.startsWith(`<${section.key}>\n`) && section.text.endsWith(`\n</${section.key}>`)));
  assert.ok(sections[3]?.text.includes('<file path="context/&quot;quoted&quot;.md">'));
  assert.ok(sections[4]?.text.includes("- review: Review a diff for bugs.\n  /agents/scout/skills/review/SKILL.md"));
  assert.doesNotMatch(sections.map((section) => section.text).join("\n"), /broken/, "what was left out is in no section");
});

test("a section with nothing to say is left out, and the others keep their places", () => {
  const keys = (snapshot: HomeSnapshot): string[] => renderSections(agent, snapshot).map((section) => section.key);

  assert.deepEqual(keys(empty), ["shrimpy"], "a home with nothing in it still gives the agent what every agent is told");
  assert.deepEqual(keys({ ...full, workspace: [] }), ["shrimpy", "soul", "context", "skills"]);
  assert.deepEqual(keys({ ...full, soul: " \n" }), ["shrimpy", "workspace", "context", "skills"]);
  assert.deepEqual(keys({ ...full, files: [] }), ["shrimpy", "workspace", "soul", "skills"]);
  assert.deepEqual(keys({ ...full, skills: [] }), ["shrimpy", "workspace", "soul", "context"]);
});

test("what every agent is told names the agent, its home and every tool of its own the agent has", () => {
  const text = baseInstructions(agent);

  assert.ok(text.includes("scout") && text.includes("/agents/scout"));
  const nope = () => Promise.reject(new Error("The tools are only listed here."));
  const installed = [
    processTools({
      run: nope,
      list: nope,
      read: nope,
      input: nope,
      killFromTool: nope,
    }, "bash"),
    chatTools(
      { recordsId: "rec_test", home: "/agents/scout", chat: () => undefined, roster: () => undefined, files: { whereIs: () => undefined, keep: () => "" } },
      { list: nope, listed: nope as never, open: nope, cancel: nope, dropForThread: nope },
    ),
    triggerTool({
      home: "/agents/scout",
      triggerCheck: {},
      listStanding: nope,
      listOnce: nope,
      scheduleOnce: nope,
      cancelOnce: nope,
      channelOf: nope,
      reloadFiles: nope,
    }),
  ];
  const tools = installed.flatMap((extension) => (extension.tools ?? []).map((tool) => tool.name));
  assert.deepEqual(tools, ["bash", "process", "post", "attach", "thread", "trigger"]);
  for (const name of tools) assert.ok(text.includes(name), `the instructions don't name ${name}`);
});
