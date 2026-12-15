import assert from "node:assert/strict";
import { test } from "node:test";
import { plain } from "../../lib/plain/index.ts";
import { type HomeRead, type Model, NOTHING_READ } from "../state/index.ts";
import { agentMember, agentView, aListing, aModel, anAgent } from "../state/testing/index.ts";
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
  const folder = reading({ folders: { notes: { value: [{ name: "README.md", kind: "file", size: 1 }] } }, files: { "notes/README.md": failed } });
  assert.deepEqual(docLevel(folder, "notes/", doc)?.needs.files, ["notes/README.md"]);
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
