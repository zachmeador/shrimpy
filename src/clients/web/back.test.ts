import assert from "node:assert/strict";
import { test } from "node:test";
import { addressOf, routeOf, upFrom, type Route } from "./address.ts";
import { backLabel, entryState, queryOf, targetOf, withQuery } from "./back.ts";

const crab = { kind: "agent", id: "mem_1" } as const;
const shrimp = { kind: "agent", id: "mem_2" } as const;
const nameOf = (agent: string): string => (agent === "mem_1" ? "crab" : agent === "mem_2" ? "shrimp" : agent);

const route = (
  agent: { kind: "agent"; id: string },
  shown: { kind: "file"; path: string } | { kind: "page" } | { kind: "thread"; thread: string | undefined; view: boolean } | undefined,
  tab: "chat" | "files" = "chat",
): Route => ({ kind: "list", list: agent, tab, shown });

const agents = addressOf({ kind: "agents" });
const crabFiles = addressOf(route(crab, undefined, "files"));
const crabPage = addressOf(route(crab, { kind: "page" }));
const crabChat = addressOf(route(crab, undefined));
const crabThread = addressOf(route(crab, { kind: "thread", thread: "th_1", view: false }));
const crabNoteA = addressOf(route(crab, { kind: "file", path: "notes/a.md" }, "files"));
const crabNoteB = addressOf(route(crab, { kind: "file", path: "notes/b.md" }, "files"));
const crabFolder = addressOf(route(crab, { kind: "file", path: "vault/" }, "files"));
const shrimpNote = addressOf(route(shrimp, { kind: "file", path: "home.md" }, "files"));

const noteA = route(crab, { kind: "file", path: "notes/a.md" }, "files");
const noteB = route(crab, { kind: "file", path: "notes/b.md" }, "files");

/** The state the entry a push of `here` on top of `prev` keeps, with `before`'s state behind it. */
const push = (here: Route, prev: string, before: unknown) => entryState(here, prev, before);

test("a file's entry keeps the last page that wasn't a file of the same home, and how far back it is", () => {
  const steps: [name: string, here: Route, prev: string, before: unknown, want: { out: string; steps: number }][] = [
    ["from the files tab", noteB, crabFiles, { up: agents }, { out: crabFiles, steps: 1 }],
    ["from a file of the same home, carrying the page and the distance", noteB, crabNoteA, { out: crabFiles, steps: 1 }, { out: crabFiles, steps: 2 }],
    ["from a file of the same home, over the agent's page", noteB, crabNoteA, { out: crabPage, steps: 1 }, { out: crabPage, steps: 2 }],
    ["from a folder of the same home", noteB, crabFolder, { out: crabFiles, steps: 1 }, { out: crabFiles, steps: 2 }],
    ["from a thread", noteB, crabThread, { up: crabChat }, { out: crabThread, steps: 1 }],
    ["from a file of another home", noteB, shrimpNote, { out: agents, steps: 1 }, { out: shrimpNote, steps: 1 }],
    ["with no state behind it, to the entry behind it", noteB, crabNoteA, null, { out: crabNoteA, steps: 1 }],
  ];
  for (const [name, here, prev, before, want] of steps) {
    assert.deepEqual(push(here, prev, before), want, name);
  }
});

test("a non-file's entry keeps the address behind it, so Back undoes it", () => {
  assert.deepEqual(push(route(crab, { kind: "thread", thread: "th_1", view: false }), crabFiles, { out: crabFiles, steps: 2 }), { up: crabFiles });
  assert.deepEqual(push(route(crab, undefined, "files"), agents, null), { up: agents });
});

test("a file's back survives A → B → A, Back, Forward, a jump, and a reload", () => {
  // files → a → b → a: each pushed entry keeps the page behind the whole chain.
  const a1 = push(noteA, crabFiles, { up: agents });
  const b1 = push(noteB, crabNoteA, a1);
  const a2 = push(noteA, crabNoteB, b1);
  assert.deepEqual(targetOf(a2), { out: crabFiles, steps: 3 }, "a → b → a keeps the files tab, three steps back");
  // Back lands on b, and Forward on a again: each entry keeps what it was pushed with, whatever the pointer did.
  assert.deepEqual(targetOf(b1), { out: crabFiles, steps: 2 }, "back one step, the middle entry keeps its own");
  assert.deepEqual(targetOf(a2), { out: crabFiles, steps: 3 }, "forward again, the entry is what it was, as after a reload");
  // A jump back three steps lands on the files tab itself, which keeps no target.
  assert.equal(targetOf({ up: crabFiles }), undefined, "the files tab keeps no target");
});

test("a search's entry keeps what was typed in it, for Back from what was opened there, and still what is behind it", () => {
  const entry = push({ kind: "search", thread: undefined }, agents, null);
  assert.equal(queryOf(entry), "");
  assert.deepEqual(withQuery(entry, "disk"), { up: agents, query: "disk" });
  assert.equal(queryOf(withQuery(entry, "disk")), "disk");
});

test("a file with no target goes to its files tab, and says so", () => {
  assert.equal(targetOf({ up: crabNoteA }), undefined, "no target behind a fresh load");
  assert.equal(addressOf(upFrom(noteB)), crabFiles);
  assert.equal(backLabel(upFrom(noteB), nameOf), "Back to crab's files");
});

test("the back button says what it goes to, by the agent's name", () => {
  const labels: [name: string, address: string, want: string][] = [
    ["the agents and rooms", agents, "Back to agents"],
    ["the agent's list", crabChat, "Back to crab"],
    ["the agent's files tab", crabFiles, "Back to crab's files"],
    ["the agent's page", crabPage, "Back to crab's page"],
    ["a thread", crabThread, "Back to thread"],
    ["a note", crabNoteA, "Back to a.md"],
    ["a folder", crabFolder, "Back to vault/"],
    ["the home's README", addressOf(route(crab, { kind: "file", path: "" }, "files")), "Back to home"],
  ];
  for (const [name, address, want] of labels) {
    assert.equal(backLabel(routeOf(address), nameOf), want, name);
  }
});
