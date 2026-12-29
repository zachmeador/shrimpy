import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Model } from "../state/index.ts";
import { agentMember, agentView, aListing, aModel, anAgent, aChatServer } from "../state/testing/index.ts";
import { agentsLevel, listLevel, pageLevel } from "../view/index.ts";
import { layoutOf, type Lists, listsAt, notesOnShow, onShow } from "./panes.ts";

const notes = { rail: ["gateway"], list: ["gateway", "agent"], thread: ["gateway", "agent", "notice"], watch: ["gateway", "agent", "notice"] };

test("each note is said once, in a pane on show, in the views that left one out", () => {
  const views: { name: string; width: number; level: 1 | 2 | 3; turned: boolean; lists: Lists; said: Record<string, string[]> }[] = [
    { name: "a phone with an agent's view on show", width: 390, level: 3, turned: true, lists: "open", said: { watch: ["gateway", "agent", "notice"] } },
    { name: "a tablet with an agent's view on show", width: 900, level: 3, turned: true, lists: "open", said: { list: ["gateway", "agent"], watch: ["notice"] } },
    { name: "a narrow desk with an agent's view on show", width: 1200, level: 3, turned: true, lists: "open", said: { rail: ["gateway"], thread: ["agent", "notice"] } },
    { name: "a tablet with nothing chosen", width: 900, level: 1, turned: false, lists: "open", said: { rail: ["gateway"] } },
    { name: "the lists folded with nothing chosen", width: 900, level: 1, turned: false, lists: "folded", said: { thread: ["gateway", "agent", "notice"] } },
    { name: "the folded lists brought back over a thread", width: 900, level: 3, turned: false, lists: "peeking", said: { rail: ["gateway"], list: ["agent"], thread: ["notice"] } },
    { name: "a phone with the lists folded at a wider width", width: 390, level: 2, turned: false, lists: "folded", said: { list: ["gateway", "agent"] } },
  ];
  for (const view of views) {
    const layout = layoutOf(view.width);
    const said = notesOnShow(onShow(layout, { level: view.level, turned: view.turned, lists: listsAt(layout, view.lists) }), notes);
    const saying = (["rail", "list", "thread", "watch"] as const).flatMap((pane) => (said(pane).length > 0 ? [[pane, said(pane)] as const] : []));
    assert.deepEqual(Object.fromEntries(saying), view.said, view.name);
  }
});

test("the styles change the page's layout at the widths its panes change at, with no width between two layouts", () => {
  const queries = [...readFileSync(new URL("./page.css", import.meta.url), "utf8").matchAll(/@container app \(([^)]*)\)/g)].map(([, query]) => query ?? "");
  const inStyles = [...new Set(queries.flatMap((query) => [...query.matchAll(/(\d+)px/g)].map(([, px]) => Number(px))))].sort((a, b) => a - b);
  const changes = Array.from({ length: 2000 }, (_, width) => width).filter((width) => layoutOf(width - 0.5) !== layoutOf(width));
  assert.deepEqual(inStyles, changes);
  assert.deepEqual(queries.filter((query) => /(min|max)-width/.test(query)), []);
});

test("a failed action on an agent's page is said in a pane on show, at every width", () => {
  const scout = agentMember("scout");
  const quiet: Model = aModel({
    open: { list: { kind: "agent", id: scout.id }, item: undefined },
    listing: aListing([anAgent("scout"), aChatServer()]),
    agents: { [scout.id]: agentView() },
  });
  const failed: Model = { ...quiet, notice: { kind: "action-failed", what: "pause", agent: "scout", problem: { said: "The trigger's file is gone." } } };
  const at = { now: 0, self: "the page", opened: new Set<string>() };
  const page = pageLevel(failed, at);
  const said = page?.notes.filter((note) => pageLevel(quiet, at)?.notes.includes(note) !== true) ?? [];
  assert.equal(said.length, 1, "the page says what failed");
  const levels = { rail: agentsLevel(failed, at).notes, list: listLevel(failed, at)?.notes ?? [], thread: page?.notes ?? [], watch: [] };
  for (const [width, level, lists] of [[390, 3, "open"], [900, 2, "open"], [900, 2, "folded"], [1200, 2, "open"], [1400, 2, "folded"]] as const) {
    const layout = layoutOf(width);
    const shown = onShow(layout, { level, turned: false, lists: listsAt(layout, lists) });
    const saying = notesOnShow(shown, levels);
    assert.equal(shown.panes.filter((pane) => saying(pane).some((note) => said.includes(note))).length, 1, `${String(width)} pixels, level ${String(level)}, ${lists}`);
  }
});
