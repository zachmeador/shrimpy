import { lexer, type Token, type Tokens } from "marked";
import { plain } from "../../lib/plain/index.ts";
import { foundIn } from "./found.ts";
import { type Mention, withMentions } from "./thread.ts";

/**
 * The elements Markdown is drawn with: Markdown's own, the HTML GitHub keeps
 * in Markdown, as its renderer answered a file of test tags on 2026-12-13, and
 * four that HTML can't make: `mention` for each `@name` of an agent
 * mentioned, `found` for what a search found, `gone` for the words of a link
 * or a picture that leads to nothing in an agent's home, and `picture` for a
 * picture of that home.
 */
export type MdTag =
  | "mention"
  | "found"
  | "gone"
  | "picture"
  | "span"
  | "mark"
  | "p"
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "h5"
  | "h6"
  | "ul"
  | "ol"
  | "li"
  | "dl"
  | "dt"
  | "dd"
  | "blockquote"
  | "pre"
  | "code"
  | "strong"
  | "em"
  | "b"
  | "i"
  | "s"
  | "del"
  | "ins"
  | "sub"
  | "sup"
  | "kbd"
  | "q"
  | "samp"
  | "var"
  | "tt"
  | "div"
  | "section"
  | "details"
  | "summary"
  | "ruby"
  | "rt"
  | "rp"
  | "a"
  | "br"
  | "hr"
  | "table"
  | "thead"
  | "tbody"
  | "tfoot"
  | "tr"
  | "th"
  | "td";

/**
 * One element. A link goes to the web or an email address by `href`, or to a
 * file of the home by `path`, a folder's ending in `/`, with the heading it
 * names in `heading`. A picture is a file of the home by `path`, with the words
 * that stand for it in `alt`, and the link it is, if it is one, in `link`. The
 * attributes GitHub keeps are in `attrs`, but for where a list starts, `start`,
 * and whether a `details` starts open, `open`.
 */
export interface MdElement {
  tag: MdTag;
  children: Md[];
  href?: string;
  path?: string;
  heading?: string;
  alt?: string;
  link?: MdElement;
  start?: number;
  open?: boolean;
  pigment?: string;
  attrs?: Record<string, string>;
  grid?: boolean;
}

export type Md = string | MdElement;

/**
 * Where a link or a picture written in Markdown leads in an agent's home: to
 * the file it is written in, `here`, by its path, from there, or by a name
 * alone. A path is `gone` where the home is known to have nothing, and
 * undefined where it would leave the home. Its paths are plain text.
 */
export interface HomeLinks {
  here: string;
  known: boolean;
  path(written: string): { path: string; gone: boolean } | undefined;
  named(name: string): string | undefined;
}

export interface MarkdownOptions {
  mentions?: readonly Mention[];
  found?: readonly string[];
  home?: HomeLinks;
}

export function markdown(text: string, options: MarkdownOptions = {}): Md[] {
  return blocks(lexer(plain(text)), options);
}

const el = (tag: MdTag, children: Md[], more: Omit<MdElement, "tag" | "children"> = {}): MdElement => ({ tag, children, ...more });

const SCHEMES = new Set(["http:", "https:", "mailto:"]);

function safeHref(href: string): string | undefined {
  try {
    const url = new URL(href);
    return SCHEMES.has(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const hasScheme = (written: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(written);

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

export const slugOf = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

/** A link written as `written`: to the web, to a file of the home or a heading of the file it is in, its words `gone` where the home has nothing, or, where it leads nowhere it may, only its words. */
function linkTo(written: string, children: Md[], options: MarkdownOptions): Md[] {
  if (hasScheme(written)) {
    const href = safeHref(written);
    return href === undefined ? children : linked(el("a", children, { href }));
  }
  const { home } = options;
  if (home === undefined || written === "") return children;
  const [file = "", heading = ""] = decodedPath(written).split("#");
  const to = file === "" ? { path: home.here, gone: false } : home.path(file);
  if (to === undefined) return children;
  const slug = slugOf(heading);
  return linked(to.gone ? el("gone", children) : el("a", children, { path: to.path, ...(slug === "" ? {} : { heading: slug }) }));
}

const isPicture = (node: Md): node is MdElement => typeof node !== "string" && node.tag === "picture";

function linked(link: MdElement): Md[] {
  if (!link.children.some(isPicture)) return [link];
  const out: Md[] = [];
  let words: Md[] = [];
  const keep = (): void => {
    if (words.some((word) => typeof word !== "string" || word.trim() !== "")) out.push({ ...link, children: words });
    else out.push(...words);
    words = [];
  };
  for (const child of link.children) {
    if (!isPicture(child)) words.push(child);
    else {
      keep();
      out.push(link.tag === "a" && child.link === undefined ? { ...child, link: { ...link, children: [] } } : child);
    }
  }
  keep();
  return out;
}

function decodedPath(written: string): string {
  try {
    return plain(decodeURI(written));
  } catch {
    return written;
  }
}

/** A picture written as `src`: one of the home's, its words `gone` where the home has nothing, or a link to one on the web, which is never fetched. */
function pictureOf(src: string, alt: string, options: MarkdownOptions, attrs?: Record<string, string>): Md {
  const words = alt === "" ? src : alt;
  if (hasScheme(src) || options.home === undefined) {
    const href = safeHref(src);
    return href === undefined ? words : el("a", [words], { href });
  }
  const to = src === "" ? undefined : options.home.path(decodedPath(src));
  if (to === undefined || !PICTURE.test(to.path)) return words;
  return to.gone ? el("gone", [words]) : el("picture", [], { path: to.path, alt: words, ...(attrs === undefined ? {} : { attrs }) });
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decoded(text: string): string {
  return plain(
    text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
      if (name.startsWith("#")) {
        const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole;
      }
      return NAMED[name.toLowerCase()] ?? whole;
    }),
  );
}

const WIKILINK = /(!?)\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g;

/** Text with Obsidian's links by name, each mention of an agent, and what a search found marked, each line break a break. */
function lines(text: string, options: MarkdownOptions): Md[] {
  const parts = !text.includes("\n") ? [text] : text.split("\n").flatMap((line, at) => (at === 0 ? [line] : [el("br", []), line]));
  return parts.flatMap((part) => (typeof part === "string" ? words(part, options) : [part]));
}

function words(text: string, options: MarkdownOptions): Md[] {
  const out: Md[] = [];
  let at = 0;
  const { home } = options;
  for (const found of home === undefined ? [] : text.matchAll(WIKILINK)) {
    const [whole, bang = "", rawName = "", heading, label] = found;
    const start = found.index;
    out.push(...said(text.slice(at, start), options));
    const name = rawName.trim();
    const path = home?.named(name);
    if (path === undefined && home?.known !== true) {
      out.push(...said(whole, options));
      at = start + whole.length;
      continue;
    }
    if (bang === "!") out.push(path === undefined || !PICTURE.test(path) ? el("gone", said(label ?? name, options)) : el("picture", [], { path, alt: label ?? name }));
    else {
      const shown = said(label ?? (heading === undefined ? name : `${name} > ${heading}`), options);
      out.push(path === undefined ? el("gone", shown) : el("a", shown, { path, ...(heading === undefined ? {} : { heading: slugOf(heading) }) }));
    }
    at = start + whole.length;
  }
  out.push(...said(text.slice(at), options));
  return out;
}

function said(text: string, options: MarkdownOptions): Md[] {
  if (text === "") return [];
  const { mentions = [], found = [] } = options;
  const mentioned: Md[] =
    mentions.length === 0
      ? [text]
      : withMentions(text, mentions).map((part) => (typeof part === "string" ? part : el("mention", [part.mention], { pigment: part.look.pigment })));
  if (found.length === 0) return mentioned;
  return mentioned.flatMap((part) => (typeof part === "string" ? foundIn(part, found).map((each) => (each.found ? el("found", [each.text]) : each.text)) : [part]));
}

/** What builds a tree from HTML's tags as they come, which can open in one token of Markdown and shut in a later one. */
class Builder {
  readonly #root: Md[] = [];
  readonly #open: { tag: string; element: MdElement; within: Md[] }[] = [];

  add(...nodes: Md[]): void {
    (this.#open.at(-1)?.element.children ?? this.#root).push(...nodes);
  }

  enter(tag: string, element: MdElement): void {
    const within = this.#open.at(-1)?.element.children ?? this.#root;
    within.push(element);
    this.#open.push({ tag, element, within });
  }

  leave(tag: string): void {
    const at = this.#open.findLastIndex((open) => open.tag === tag);
    if (at !== -1) this.#shut(at);
  }

  done(): Md[] {
    this.#shut(0);
    return this.#root;
  }

  #shut(at: number): void {
    for (const { tag, element, within } of this.#open.splice(at).reverse()) {
      if (tag === "a") within.splice(within.lastIndexOf(element), 1, ...linked(element));
    }
  }
}

const KEPT = new Set<string>([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "div",
  "section",
  "blockquote",
  "pre",
  "code",
  "b",
  "i",
  "strong",
  "em",
  "s",
  "del",
  "ins",
  "sub",
  "sup",
  "kbd",
  "mark",
  "q",
  "samp",
  "var",
  "tt",
  "span",
  "details",
  "summary",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "ruby",
  "rt",
  "rp",
  "a",
  "br",
  "hr",
]);
const EMPTY = new Set(["br", "hr", "img", "source", "wbr"]);
const AS_WRITTEN = new Set(["script", "style", "iframe", "textarea", "title", "xmp", "noembed", "noframes", "plaintext"]);
const KEPT_ATTRS: Record<string, RegExp> = {
  align: /^(left|right|center|justify)$/i,
  width: /^\d{1,4}%?$/,
  height: /^\d{1,4}%?$/,
  title: /^[^\u0000-\u001f]{0,200}$/,
  open: /^.*$/,
  start: /^\d{1,6}$/,
  colspan: /^\d{1,3}$/,
  rowspan: /^\d{1,3}$/,
};

const TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function attrsOf(written: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const [, name = "", double, single, bare] of written.matchAll(ATTR)) attrs[name.toLowerCase()] = decoded(double ?? single ?? bare ?? "");
  return attrs;
}

function keptAttrs(tag: string, all: Record<string, string>): Omit<MdElement, "tag" | "children"> {
  const { open, start, ...attrs } = Object.fromEntries(Object.entries(all).filter(([name, value]) => KEPT_ATTRS[name]?.test(value) === true));
  const first = start === undefined ? 1 : Number(start);
  return {
    ...(tag === "ol" && first !== 1 ? { start: first } : {}),
    ...(tag === "details" && open !== undefined ? { open: true } : {}),
    ...(Object.keys(attrs).length === 0 ? {} : { attrs }),
  };
}

/** HTML as GitHub keeps it in Markdown, put into `builder`: kept tags and their words, any other tag's words alone, and the tags it shows as written as text. */
function html(builder: Builder, written: string, options: MarkdownOptions): void {
  let at = 0;
  const text = (raw: string): void => {
    if (raw !== "") builder.add(...said(decoded(raw), options));
  };
  for (const found of written.matchAll(TAG)) {
    const [whole, closing = "", rawTag = "", rawAttrs = "", selfClosing = ""] = found;
    const start = found.index;
    if (start < at) continue;
    text(written.slice(at, start));
    at = start + whole.length;
    if (rawTag === "") continue;
    const tag = rawTag.toLowerCase();
    if (AS_WRITTEN.has(tag)) {
      const end = closing === "" ? written.toLowerCase().indexOf(`</${tag}`, at) : -1;
      const shut = end === -1 ? at : written.indexOf(">", end) + 1 || written.length;
      builder.add(written.slice(start, shut));
      at = shut;
      continue;
    }
    const attrs = attrsOf(rawAttrs);
    if (closing !== "") builder.leave(tag);
    else if (tag === "img") builder.add(pictureOf(attrs.src ?? "", attrs.alt ?? "", options, keptAttrs(tag, attrs).attrs));
    else if (tag === "a") {
      const [link] = linkTo(attrs.href ?? "", [], options);
      if (link !== undefined && typeof link !== "string" && selfClosing === "") builder.enter(tag, link);
    } else if (KEPT.has(tag)) {
      const element = el(tag as MdTag, [], keptAttrs(tag, attrs));
      if (EMPTY.has(tag) || selfClosing !== "") builder.add(element);
      else builder.enter(tag, element);
    }
  }
  text(written.slice(at));
}

function blocks(tokens: readonly Token[], options: MarkdownOptions): Md[] {
  const builder = new Builder();
  for (const token of tokens) {
    if (token.type === "html") html(builder, (token as Tokens.HTML).text, options);
    else builder.add(...block(token, options));
  }
  return builder.done();
}

function block(token: Token, options: MarkdownOptions): Md[] {
  switch (token.type) {
    case "space":
    case "def":
      return [];
    case "paragraph": {
      const inner = inline((token as Tokens.Paragraph).tokens, options);
      const pictures = inner.filter((node) => typeof node !== "string" || node.trim() !== "");
      const grid = pictures.length > 1 && pictures.every(isPicture);
      return [el("p", grid ? pictures : inner, grid ? { grid } : {})];
    }
    case "heading": {
      const { depth, tokens, text } = token as Tokens.Heading;
      return [el(`h${String(Math.min(6, Math.max(1, depth)))}` as MdTag, inline(tokens, options), { heading: slugOf(decoded(text)) })];
    }
    case "code":
      return [el("pre", [el("code", [(token as Tokens.Code).text])])];
    case "blockquote":
      return [el("blockquote", blocks((token as Tokens.Blockquote).tokens, options))];
    case "hr":
      return [el("hr", [])];
    case "list": {
      const list = token as Tokens.List;
      const items = list.items.map((item) => el("li", blocks(item.tokens, options)));
      return [list.ordered ? el("ol", items, typeof list.start === "number" && list.start !== 1 ? { start: list.start } : {}) : el("ul", items)];
    }
    case "table": {
      const table = token as Tokens.Table;
      const row = (cells: Tokens.TableCell[], tag: "th" | "td"): MdElement => el("tr", cells.map((cell) => el(tag, inline(cell.tokens, options))));
      return [el("table", [el("thead", [row(table.header, "th")]), el("tbody", table.rows.map((cells) => row(cells, "td")))])];
    }
    case "text": {
      const { tokens, text } = token as Tokens.Text;
      return tokens === undefined ? lines(decoded(text), options) : inline(tokens, options);
    }
    default:
      return inline([token], options);
  }
}

function inline(tokens: readonly Token[], options: MarkdownOptions): Md[] {
  const builder = new Builder();
  for (const token of tokens) {
    if (token.type === "html") html(builder, (token as Tokens.Tag).text, options);
    else builder.add(...inlineOne(token, options));
  }
  return builder.done();
}

function inlineOne(token: Token, options: MarkdownOptions): Md[] {
  switch (token.type) {
    case "text": {
      const { tokens: inner, text } = token as Tokens.Text;
      return inner === undefined ? lines(decoded(text), options) : inline(inner, options);
    }
    case "escape":
      return [(token as Tokens.Escape).text];
    case "strong":
      return [el("strong", inline((token as Tokens.Strong).tokens, options))];
    case "em":
      return [el("em", inline((token as Tokens.Em).tokens, options))];
    case "del":
      return [el("del", inline((token as Tokens.Del).tokens, options))];
    case "codespan":
      return [el("code", [(token as Tokens.Codespan).text])];
    case "br":
      return [el("br", [])];
    case "link": {
      const link = token as Tokens.Link;
      return linkTo(link.href, inline(link.tokens, options), options);
    }
    case "image": {
      const image = token as Tokens.Image;
      return [pictureOf(image.href, decoded(image.text), options)];
    }
    case "checkbox":
      return [(token as Tokens.Checkbox).checked ? "☑ " : "☐ "];
    default:
      return "tokens" in token && Array.isArray(token.tokens) ? inline(token.tokens as Token[], options) : [token.raw];
  }
}
