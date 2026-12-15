/*
 * What an agent wrote, drawn from its Markdown as elements, never set as
 * HTML; and what the person wrote, as the text it is. Each `@name` of an agent
 * a message mentions is in that agent's pigment.
 */
import { type ComponentChild, type ComponentChildren, h } from "preact";
import { useMemo } from "preact/hooks";
import { foundIn, type HomeLinks, markdown, type Md, type MdElement, type Mention, withMentions } from "../view/index.ts";

export interface HomeDrawing {
  open(path: string, heading: string | undefined): void;
  picture?: { view(path: string): void; image(node: MdElement): ComponentChild };
}

export interface MessageHome {
  links: HomeLinks;
  open(path: string, heading: string | undefined): void;
}

function linkOf(link: MdElement, key: number, children: ComponentChildren, home: HomeDrawing | undefined, picture: boolean): ComponentChild {
  const { path, heading } = link;
  const look = picture ? "pic" : undefined;
  if (path === undefined) {
    return (
      <a key={key} class={look} href={link.href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  if (home === undefined) return children;
  return (
    <a key={key} class={look} role="link" tabIndex={0} title={path} onClick={() => home.open(path, heading)} onKeyDown={(event) => event.key === "Enter" && home.open(path, heading)}>
      {children}
    </a>
  );
}

export function draw(node: Md, key: number, home?: HomeDrawing): ComponentChild {
  if (typeof node === "string") return node;
  const children = node.children.map((child, at) => draw(child, at, home));
  if (node.tag === "a") return linkOf(node, key, children, home, false);
  if (node.tag === "picture") {
    if (home === undefined) return node.alt ?? "";
    const { path = "", alt, link } = node;
    const { picture } = home;
    if (picture === undefined) return linkOf(link ?? { tag: "a", children: [], path }, key, alt, home, false);
    if (link !== undefined) return linkOf(link, key, picture.image(node), home, true);
    return (
      <button key={key} class="pic" type="button" title={alt} aria-label={alt} onClick={() => picture.view(path)}>
        {picture.image(node)}
      </button>
    );
  }
  if (node.tag === "mention") return h("span", { key, class: `mention pg-${node.pigment ?? ""}` }, children);
  if (node.tag === "found") return h("mark", { key, class: "hit" }, children);
  if (node.tag === "gone") return h("span", { key, class: "gone" }, children);
  if (node.tag === "ol") return h("ol", { key, start: node.start, ...node.attrs }, children);
  if (node.tag === "details") return h("details", { key, open: node.open, ...node.attrs }, children);
  if (node.tag === "p" && node.grid === true) return h("div", { key, class: "grid" }, children);
  if (node.heading !== undefined) return h(node.tag, { key, "data-h": node.heading, ...node.attrs }, children);
  return h(node.tag, { key, ...node.attrs }, children);
}

const NONE: readonly Mention[] = [];
const NOTHING: readonly string[] = [];

/** Markdown, drawn, with a line break wherever the text has one, as in a chat message. */
export function Prose({ text, streaming = false, mentions = NONE, found = NOTHING, home }: { text: string; streaming?: boolean; mentions?: readonly Mention[]; found?: readonly string[]; home?: MessageHome }) {
  const drawn = useMemo(
    () => markdown(text, { mentions, found, home: home?.links }).map((node, key) => draw(node, key, home)),
    [text, mentions, found, home],
  );
  return <div class={streaming ? "prose streaming" : "prose"}>{drawn}</div>;
}

/** Words with what a search found in them marked. */
export function Found({ text, found }: { text: string; found: readonly string[] }) {
  return (
    <>
      {foundIn(text, found).map((part, at) =>
        part.found ? (
          <mark key={at} class="hit">
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

/** Text as it was written, line breaks and all. */
export function Plain({ text, mentions = NONE, found = NOTHING }: { text: string; mentions?: readonly Mention[]; found?: readonly string[] }) {
  const said = withMentions(text, mentions).map((part, at) =>
    typeof part === "string" ? (
      <Found key={at} text={part} found={found} />
    ) : (
      <span key={at} class={`mention pg-${part.look.pigment}`}>
        {part.mention}
      </span>
    ),
  );
  return <div class="prose plain">{said}</div>;
}
