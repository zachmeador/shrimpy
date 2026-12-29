import assert from "node:assert/strict";
import { test } from "node:test";
import { addressOf, homeFileOf, type Route, routeOf, upFrom } from "./address.ts";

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

test("up from a route is the level above it, and a file's is its files tab", () => {
  const agent = { kind: "agent", id: "mem_1" } as const;
  const room = { kind: "room", id: "ch_1" } as const;
  const file = { kind: "file", path: "vault/notes.md" } as const;
  const thread = { kind: "thread", thread: "th_1", view: false } as const;
  const up: [name: string, from: Route, want: Route][] = [
    ["a file to its files tab", { kind: "list", list: agent, tab: "chat", shown: file }, { kind: "list", list: agent, tab: "files", shown: undefined }],
    ["a file on the files tab stays there", { kind: "list", list: agent, tab: "files", shown: file }, { kind: "list", list: agent, tab: "files", shown: undefined }],
    ["a folder to its files tab", { kind: "list", list: agent, tab: "files", shown: { kind: "file", path: "vault/" } }, { kind: "list", list: agent, tab: "files", shown: undefined }],
    ["the agent's page to the list's chat tab", { kind: "list", list: agent, tab: "chat", shown: { kind: "page" } }, { kind: "list", list: agent, tab: "chat", shown: undefined }],
    ["a thread to the list's chat tab", { kind: "list", list: agent, tab: "chat", shown: thread }, { kind: "list", list: agent, tab: "chat", shown: undefined }],
    ["the agent's view to the conversation", { kind: "list", list: agent, tab: "chat", shown: { ...thread, view: true } }, { kind: "list", list: agent, tab: "chat", shown: thread }],
    ["a list to the agents and rooms", { kind: "list", list: agent, tab: "chat", shown: undefined }, { kind: "agents" }],
    ["a list's other tab to the agents and rooms", { kind: "list", list: agent, tab: "files", shown: undefined }, { kind: "agents" }],
    ["a room's thread to the room's list", { kind: "list", list: room, tab: "chat", shown: thread }, { kind: "list", list: room, tab: "chat", shown: undefined }],
    ["a search thread to the search", { kind: "search", thread: { id: "th_1", view: true } }, { kind: "search", thread: { id: "th_1", view: false } }],
    ["a search thread without a view to the search", { kind: "search", thread: { id: "th_1", view: false } }, { kind: "search", thread: undefined }],
    ["the search to the agents and rooms", { kind: "search", thread: undefined }, { kind: "agents" }],
    ["a thread by its ID to the agents and rooms", { kind: "thread", thread: "th_1" }, { kind: "agents" }],
    ["the agents and rooms, to themselves", { kind: "agents" }, { kind: "agents" }],
  ];
  for (const [name, from, want] of up) assert.deepEqual(upFrom(from), want, name);
});

test("a route names the file it opens, as an agent and a path", () => {
  const agent = { kind: "agent", id: "mem_1" } as const;
  const room = { kind: "room", id: "ch_1" } as const;
  const files: [name: string, route: Route, want: { agent: string; path: string } | undefined][] = [
    ["a file of an agent's home", { kind: "list", list: agent, tab: "files", shown: { kind: "file", path: "vault/notes.md" } }, { agent: "mem_1", path: "vault/notes.md" }],
    ["a folder of an agent's home", { kind: "list", list: agent, tab: "files", shown: { kind: "file", path: "vault/" } }, { agent: "mem_1", path: "vault/" }],
    ["the home's README", { kind: "list", list: agent, tab: "files", shown: { kind: "file", path: "" } }, { agent: "mem_1", path: "" }],
    ["a thread of an agent's list", { kind: "list", list: agent, tab: "chat", shown: { kind: "thread", thread: "th_1", view: false } }, undefined],
    ["the agent's page", { kind: "list", list: agent, tab: "chat", shown: { kind: "page" } }, undefined],
    ["a list without a shown thing", { kind: "list", list: agent, tab: "files", shown: undefined }, undefined],
    ["a room's list", { kind: "list", list: room, tab: "chat", shown: undefined }, undefined],
    ["the agents and rooms", { kind: "agents" }, undefined],
  ];
  for (const [name, route, want] of files) assert.deepEqual(homeFileOf(route), want, name);
});
