import assert from "node:assert/strict";
import { test } from "node:test";
import { plain } from "../../lib/plain/index.ts";
import { type HomeLinks, type Md, markdown } from "./markdown.ts";

const DRAWN = new Set([
  ..."p h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code strong em b i s del ins sub sup kbd mark q samp var tt span div section".split(" "),
  ..."details summary ruby rt rp a br hr table thead tbody tfoot tr th td mention found gone picture".split(" "),
]);

const elements = (nodes: Md[]): Exclude<Md, string>[] => nodes.flatMap((node) => (typeof node === "string" ? [] : [node, ...elements(node.children)]));
const text = (nodes: Md[]): string => nodes.map((node) => (typeof node === "string" ? node : text(node.children))).join("");

const strings = (nodes: Md[]): string[] =>
  nodes.flatMap((node) =>
    typeof node === "string"
      ? [node]
      : [
          ...[node.href, node.path, node.heading, node.alt, node.pigment, ...Object.values(node.attrs ?? {})].filter((each) => each !== undefined),
          ...strings(node.link === undefined ? [] : [node.link]),
          ...strings(node.children),
        ],
  );

const files = ["notes/a.md", "notes/b.md", "pictures/sea.png", "README.md"];
const home: HomeLinks = {
  here: "notes/a.md",
  known: true,
  path: (written) => ({
    path: ["notes", ...written.split("/")].reduce<string[]>((out, part) => (part === ".." ? out.slice(0, -1) : part === "." || part === "" ? out : [...out, part]), []).join("/"),
    gone: false,
  }),
  named: (name) => files.find((path) => path.split("/").at(-1)?.replace(/\.md$/, "") === name || path.split("/").at(-1) === name),
};

test("Markdown from an agent can't put a script on the page, or have it fetch anything", () => {
  const written = [
    "<script>alert(1)</script>",
    '<img src="x" onerror="alert(2)">',
    "[a link](javascript:alert(3)) and [another](data:text/html,<script>alert(4)</script>)",
    '<a href="javascript:alert(5)">click</a>',
    "![a picture](https://example.com/watching.png)",
    "######## too deep",
    "[a page](https://example.com/page) and <mailto:me@example.com>",
  ].join("\n\n");
  const drawn = markdown(written);
  const all = elements(drawn);

  assert.deepEqual(all.map((each) => each.tag).filter((tag) => !DRAWN.has(tag)), [], "only Markdown's own elements are drawn");
  assert.deepEqual(
    all.flatMap((each) => (each.href === undefined ? [] : [each.href])),
    ["https://example.com/watching.png", "https://example.com/page", "mailto:me@example.com"],
    "a link goes only to the web or to an email address, and a picture is a link, not fetched",
  );
  assert.match(text(drawn), /<script>alert\(1\)<\/script>/, "HTML is shown as the text it is");
});

test("nothing Markdown is drawn with holds what a terminal would act on, whatever its entities and percent-encodings decode to", () => {
  const osc = "&#x1b;]52;c;cHduZWQ=&#7;";
  const written = [
    `# A &#x1b;[2J heading &#x202e;${osc}`,
    `Text ${osc} with &#x9b;31m, &#x202e;reversed &#x2066;words&#x2069; and raw \u001b[31mred\u001b[0m.`,
    "[a path](%1b%5b31m.md), [a heading](b.md#%1b]0;title%07part) and [reversed](%E2%80%AEevil.md)",
    "[[b|&#x1b;[31mbee]], [[&#x9b;2Jb]] and ![[sea.png|&#x202e;sea]]",
    "![a &#x9b;2J picture &#7;](../pictures/%1b.png) and ![&#x202e;sea](../pictures/sea.png)",
    '<h2 title="&#x9b;2J">A <kbd title="&#x1b;]0;t&#7;">&#x1b;[31mkey</kbd></h2>',
    '<img src="../pictures/%e2%80%aesea.png" alt="&#x1b;[31mred&#x202e;" title="&#x9b;2J" width="40">',
  ].join("\n\n");
  const drawn = markdown(written, { home });
  const all = elements(drawn);

  for (const each of strings(drawn)) assert.equal(plain(each), each, JSON.stringify(each));
  assert.ok(all.filter((each) => each.tag === "a" && each.path !== undefined).length >= 5, "the links are drawn");
  assert.ok(all.filter((each) => each.tag === "picture" && each.alt !== undefined).length >= 3, "the pictures are drawn");
  assert.ok(all.some((each) => each.tag === "h1" && each.heading !== undefined) && all.some((each) => each.attrs !== undefined), "the headings and attributes are drawn");
});

test("the HTML GitHub keeps in Markdown is drawn, with no attribute that styles or scripts, and any other tag leaves its words", () => {
  const written = [
    "<details open><summary>The <kbd>Ctrl</kbd> key</summary>",
    "",
    "Inside, **Markdown** still reads.",
    "",
    "</details>",
    "",
    '<p align="center" style="color:red" class="x" onclick="alert(1)">H<sub>2</sub>O and <u>under</u> and <font color="red">red</font></p>',
    "",
    '<table><tr><td colspan="2" width="javascript:1">cell</td></tr></table>',
    "",
    '<ol start="3"><li>third</li></ol>',
  ].join("\n");
  const drawn = markdown(written);
  const all = elements(drawn);
  const details = all.find((each) => each.tag === "details");
  assert.ok(details !== undefined, "a details block is kept");
  assert.equal(details.open, true, "it says it starts open");
  assert.match(text(details.children), /The Ctrl key/);
  assert.ok(elements(details.children).some((each) => each.tag === "strong"), "Markdown inside it still reads");
  const paragraph = all.find((each) => each.tag === "p" && each.attrs !== undefined);
  assert.deepEqual(paragraph?.attrs, { align: "center" }, "style, class and handlers are dropped");
  assert.ok(all.some((each) => each.tag === "sub"));
  assert.ok(!all.some((each) => (each.tag as string) === "u" || (each.tag as string) === "font"), "a tag GitHub drops leaves its words");
  assert.match(text(drawn), /under and red/);
  assert.deepEqual(all.find((each) => each.tag === "td")?.attrs, { colspan: "2" });
  assert.equal(all.find((each) => each.tag === "ol")?.start, 3, "a list starts where its HTML says, as a Markdown list does");
});

test("what a search found is told apart from what a note's writer marked, and a mention from any other span", () => {
  const look = { sigil: [], pigment: "sky" as const };
  const drawn = markdown('The <mark>tide</mark> is <span title="high">high</span>, @scout says of the tide.', { mentions: [{ name: "scout", look }], found: ["tide"] });
  const all = elements(drawn);
  assert.deepEqual(all.filter((each) => each.tag === "mark").map((each) => text(each.children)), ["tide"], "the writer's mark");
  assert.equal(all.filter((each) => each.tag === "found").length, 2, "what was found, in the writer's mark too");
  assert.deepEqual(all.filter((each) => each.tag === "mention").map((each) => [text(each.children), each.pigment]), [["@scout", "sky"]]);
  assert.deepEqual(all.filter((each) => each.tag === "span").map((each) => [text(each.children), each.pigment]), [["high", undefined]]);
});

test("a link or a picture of an agent's home is found by its path or by its name, and one to nothing says so", () => {
  const drawn = markdown("[[b]], [[b|bee]], [[b#Some Part]], [[nowhere]], [up](../README.md), [below](#Some-Part) and ![the sea](../pictures/sea.png) and ![[sea.png]]", { home });
  const all = elements(drawn);
  assert.deepEqual(
    all.filter((each) => each.tag === "a").map((each) => [each.path, each.heading, text(each.children)]),
    [
      ["notes/b.md", undefined, "b"],
      ["notes/b.md", undefined, "bee"],
      ["notes/b.md", "some-part", "b > Some Part"],
      ["README.md", undefined, "up"],
      ["notes/a.md", "some-part", "below"],
    ],
  );
  assert.deepEqual(all.filter((each) => each.tag === "gone").map((each) => text(each.children)), ["nowhere"]);
  assert.deepEqual(all.filter((each) => each.tag === "picture").map((each) => [each.path, each.alt]), [
    ["pictures/sea.png", "the sea"],
    ["pictures/sea.png", "sea.png"],
  ]);
});

test("a picture that is a link holds where the link goes, and stands outside it, so a client draws the two as one control", () => {
  const written = [
    "[![the sea](../pictures/sea.png)](b.md) and [the sea ![the sea](../pictures/sea.png)](https://example.com/sea)",
    '<p align="center"><a href="b.md"><img src="../pictures/sea.png" width="40"></a></p>',
  ].join("\n\n");
  const all = elements(markdown(written, { home }));
  assert.ok(!all.some((each) => each.tag === "a" && elements(each.children).some((child) => child.tag === "picture")), "no picture is inside a link");
  assert.deepEqual(
    all.filter((each) => each.tag === "picture").map((each) => [each.link?.path, each.link?.href]),
    [
      ["notes/b.md", undefined],
      [undefined, "https://example.com/sea"],
      ["notes/b.md", undefined],
    ],
  );
  assert.ok(all.some((each) => each.tag === "a" && text(each.children) === "the sea "), "the words beside a picture stay a link");
});

test("a name is only a link to nothing once the home's files are known", () => {
  const drawn = JSON.stringify(markdown("see [[plan]] and ![[sea.png]]", { home: { ...home, known: false, named: () => undefined } }));
  assert.ok(!drawn.includes('"gone"') && drawn.includes("[[plan]]") && drawn.includes("![[sea.png]]"), drawn);
  assert.ok(JSON.stringify(markdown("see [[plan]]", { home: { ...home, named: () => undefined } })).includes('"gone"'));
});
