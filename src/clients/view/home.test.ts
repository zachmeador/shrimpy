import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SEARCH_LIMIT } from "../../contracts/chat/index.ts";
import { plain } from "../../lib/plain/index.ts";
import { type HomeRead, type Model, NOTHING_READ } from "../state/index.ts";
import { agentMember, agentView, aListing, aMessage, aModel, anAgent, homeEntries } from "../state/testing/index.ts";
import { docLevel, filesLevel, type Md, searchLevel } from "./index.ts";

const at = { now: Date.now(), self: "this test" };
const scout = agentMember("scout");

function reading(home: Partial<HomeRead>, parts: Partial<Model> = {}): Model {
  return aModel({
    open: { list: { kind: "agent", id: scout.id }, item: undefined },
    listing: aListing([anAgent("scout")]),
    agents: { [scout.id]: agentView() },
    home: { ...NOTHING_READ, ...home },
    ...parts,
  });
}

const indexOf = (paths: readonly string[], cut = false): HomeRead["index"] => ({ value: { files: paths.map((path) => ({ path, size: 1, changed: 0 })), cut } });
const elements = (nodes: Md[]): Exclude<Md, string>[] => nodes.flatMap((node) => (typeof node === "string" ? [] : [node, ...elements(node.children)]));
const doc = { ...at, sort: "name" as const, found: [] };

test("a note's links open a folder as a folder and a heading of the note itself, and lead to nothing only where the home's whole index says so", () => {
  const note = "[a folder](sub/), [the same folder](sub), [the home](../), [below](#a-part), [there](b.md), [nowhere](nope.md) and ![nothing](nope.png)\n\n## A part";
  const files = { "notes/a.md": { value: { kind: "text" as const, text: note } } };
  const links = (index: HomeRead["index"]): (string | undefined)[][] => {
    const shown = docLevel(reading({ files, index }), "notes/a.md", doc)?.shown;
    assert.ok(shown?.kind === "markdown");
    return elements(shown.doc)
      .filter((each) => each.tag === "a" || each.tag === "gone" || each.tag === "picture")
      .map((each) => [each.tag, each.path, each.heading]);
  };
  const paths = ["notes/a.md", "notes/b.md", "notes/sub/c.md"];
  const known = [
    ["a", "notes/sub/", undefined],
    ["a", "notes/sub/", undefined],
    ["a", "", undefined],
    ["a", "notes/a.md", "a-part"],
    ["a", "notes/b.md", undefined],
  ];
  assert.deepEqual(links(indexOf(paths)), [...known, ["gone", undefined, undefined], ["gone", undefined, undefined]]);
  const unknown = [
    ["a", "notes/nope.md", undefined],
    ["picture", "notes/nope.png", undefined],
  ];
  assert.deepEqual(links(indexOf(paths, true)), [...known, ...unknown], "an index cut short doesn't say what isn't there");
  assert.deepEqual(links(undefined), [known[0], ["a", "notes/sub", undefined], ...known.slice(2), ...unknown], "nor does one not read yet");
});

test("a picture or a README whose read failed is still needed, so a client asks for it again", () => {
  const failed = { problem: { said: "The agent isn't reached." } };
  const note = "![the sea](sea.png) ![the shore](shore.png) ![a drawing](drawing.svg)";
  const files = { "notes/a.md": { value: { kind: "text" as const, text: note } }, "notes/drawing.svg": failed };
  const thumbnails = { "notes/sea.png": failed, "notes/shore.png": { value: { mediaType: "image/png", data: "" } } };
  assert.deepEqual(docLevel(reading({ files, thumbnails }), "notes/a.md", doc)?.needs, { files: ["notes/drawing.svg"], thumbnails: ["notes/sea.png"] });
  const folder = reading({ folders: { notes: { value: homeEntries("README.md") } }, files: { "notes/README.md": failed } });
  assert.deepEqual(docLevel(folder, "notes/", doc)?.needs.files, ["notes/README.md"]);
});

test("a folder with nothing in it is an empty row, and so is an open one that turns out to be empty", () => {
  const rows = (folders: HomeRead["folders"]): string[][] =>
    (filesLevel(reading({ folders }), { ...at, query: "", opened: new Set(["vault", "vault/drafts"]) })?.tree ?? []).map((row) => [row.kind, row.path]);
  const top = { value: homeEntries("inbox/", "vault") };
  const vault = { value: homeEntries("drafts", "plan.md") };
  assert.deepEqual(rows({ "": top, vault }), [["folder", "vault"], ["folder", "vault/drafts"], ["file", "vault/plan.md"], ["empty", "inbox"]]);
  assert.deepEqual(rows({ "": top, vault, "vault/drafts": { value: [] } }).find(([, path]) => path === "vault/drafts"), ["empty", "vault/drafts"]);
});

test("context/ is one row, and one page of the files the agent reads there, which a file of it opens at that file", () => {
  const text = (written: string): HomeRead["files"][string] => ({ value: { kind: "text", text: written } });
  const home: Partial<HomeRead> = {
    folders: { "": { value: homeEntries("context", "vault") }, context: { value: homeEntries("boats.md", "map.txt", "tides.md") } },
    context: {
      value: {
        files: ["context/boats.md", "context/tides.md"],
        skipped: [{ path: "context/map.txt", kind: "file", reason: "not Markdown" }, { path: "context/old.md", kind: "other", reason: "broken symlink" }],
      },
    },
    files: { "context/boats.md": text("Two boats."), "context/tides.md": text("The boats wait for the tide."), "context/map.txt": text("A map.") },
  };
  const rows = filesLevel(reading(home), { ...at, query: "", opened: new Set(["context"]) })?.tree.map((row) => [row.kind, row.path]);
  assert.deepEqual(rows, [["context", "context"], ["folder", "vault"]], "with no rows under it");

  const page = docLevel(reading(home), "context/tides.md", { ...doc, found: ["boats"] });
  assert.equal(page?.path, "context/");
  assert.equal(page.context?.at, "context/tides.md");
  assert.deepEqual(page.reads, ["context/boats.md", "context/tides.md"]);
  const marked = page.context.files.map(({ path, shown }) => [path, shown?.kind === "markdown" && elements(shown.doc).some((each) => each.tag === "found")]);
  assert.deepEqual(marked, [["context/boats.md", false], ["context/tides.md", true]], "with what was found marked only in the file that was opened");
  assert.deepEqual(page.context.skipped.map(({ path, opens }) => [path, opens]), [["context/map.txt", true], ["context/old.md", false]]);

  assert.equal(docLevel(reading(home), "context/map.txt", doc)?.shown?.kind, "text", "a file the agent skips has a page of its own");
  assert.equal(docLevel(reading({ ...home, context: undefined }), "context/tides.md", doc)?.shown, undefined, "and nothing is shown before it is known which page it is");
});

test("a file shown as text holds nothing a terminal would act on, an SVG's source too, while the SVG is drawn from the file as it was read", () => {
  const written = "<svg>\u001b]52;c;cHduZWQ=\u0007 \u202eevil</svg>";
  const shownOf = (path: string) => docLevel(reading({ files: { [path]: { value: { kind: "text", text: written } } } }), path, doc)?.shown;
  const svg = shownOf("drawing.svg");
  assert.ok(svg?.kind === "svg");
  assert.equal(svg.source, plain(written));
  assert.equal(svg.svg, written);
  const note = shownOf("note.md");
  assert.equal(note?.kind === "markdown" ? note.source : undefined, plain(written));
  const text = shownOf("notes.txt");
  assert.equal(text?.kind === "text" ? text.text : undefined, plain(written));
});

test("what is typed in a field that finds comes back on one line, with nothing a terminal would act on, and with its spaces as typed", () => {
  const typed = "the \u001b[31mtide\u001b[0m\nturns ";
  assert.equal(filesLevel(reading({}), { ...at, query: typed, opened: new Set() })?.query, "the tide turns ");
  assert.equal(searchLevel(aModel({ search: { query: typed, hits: undefined, problem: undefined } }), at)?.query, "the tide turns ");
});

test("a search with as many hits as chat returns doesn't give their number as every match", () => {
  const hit = { message: aMessage("msg_1", scout, "the tide turns"), threadName: null };
  const tally = (count: number) => {
    const hits = Array.from({ length: count }, () => hit);
    return searchLevel(aModel({ search: { query: "tide", hits, problem: undefined } }), at)?.said?.replace(String(count), "N");
  };
  assert.equal(tally(MAX_SEARCH_LIMIT - 1), tally(MAX_SEARCH_LIMIT - 2));
  assert.notEqual(tally(MAX_SEARCH_LIMIT), tally(MAX_SEARCH_LIMIT - 1));
});
