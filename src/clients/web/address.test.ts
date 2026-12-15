import assert from "node:assert/strict";
import { test } from "node:test";
import { addressOf, type Route, routeOf } from "./address.ts";

test("an address opens again what was open when the page took it", () => {
  const agent = { kind: "agent", id: "mem_1" } as const;
  const routes: Route[] = [
    { kind: "agents" },
    { kind: "list", list: agent, tab: "chat", shown: undefined },
    { kind: "list", list: agent, tab: "files", shown: undefined },
    { kind: "list", list: agent, tab: "chat", shown: { kind: "thread", thread: "th_1", view: true } },
    { kind: "list", list: agent, tab: "files", shown: { kind: "file", path: "vault/notes/a note.md" } },
    { kind: "list", list: agent, tab: "files", shown: { kind: "file", path: "vault/" } },
    { kind: "list", list: agent, tab: "files", shown: { kind: "file", path: "" } },
    { kind: "list", list: { kind: "room", id: "ch_1" }, tab: "chat", shown: { kind: "thread", thread: undefined, view: false } },
    { kind: "thread", thread: "th_1" },
    { kind: "search", thread: undefined },
    { kind: "search", thread: { id: "th_1", view: false } },
    { kind: "search", thread: { id: "th_1", view: true } },
  ];
  for (const route of routes) assert.deepEqual(routeOf(addressOf(route)), route, addressOf(route));
});
