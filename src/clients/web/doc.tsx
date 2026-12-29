import type { ComponentChild } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { ClientState } from "../state/index.ts";
import type { ContextPage, DocLevel, MdElement, Shown } from "../view/index.ts";
import { EMPTY, EMPTY_FOLDER, FOLDER_ORDERS, foundIn, inFolder, LINKED_FROM, skippedFiles, SOURCE } from "../view/index.ts";
import type { FolderSort, OpenFile, Seek } from "./browse.tsx";
import { Orders, PlainRow } from "./home.tsx";
import { Glyph } from "./marks.tsx";
import { draw, Found, type HomeDrawing } from "./prose.tsx";
import { Head, Notes } from "./thread.tsx";
import { CONTROLS, newThreadAbout } from "./words.ts";

const dataOf = (picture: { mediaType: string; data: string }): string =>
  `data:${picture.mediaType};base64,${picture.data}`;

function pictureSrc(state: ClientState, path: string): string | undefined {
  const { home } = state.model();
  const whole = /\.(svg|avif)$/i.test(path);
  const read = whole ? home.files[path] : home.thumbnails[path];
  if (read === undefined || "problem" in read) return undefined;
  const value = read.value as { kind?: string; mediaType?: string; data?: string; text?: string };
  if (value.kind === "text" && value.text !== undefined) return `data:image/svg+xml,${encodeURIComponent(value.text)}`;
  return value.mediaType !== undefined && value.data !== undefined ? dataOf({ mediaType: value.mediaType, data: value.data }) : undefined;
}

/** A file's text where it is shown as text: a plain file's always, and a note's or an SVG's as its source. */
const textOf = (shown: Shown | undefined, source: boolean): string | undefined => {
  if (shown?.kind === "text") return shown.text;
  if (!source) return undefined;
  return shown?.kind === "markdown" || shown?.kind === "svg" ? shown.source : undefined;
};

function marksBefore(text: string, found: readonly string[], line: number): number {
  const start = text.split("\n", line - 1).reduce((sum, each) => sum + each.length + 1, 0);
  let at = 0;
  let marks = 0;
  for (const part of foundIn(text, found)) {
    if (at >= start) break;
    if (part.found) marks += 1;
    at += part.text.length;
  }
  return marks;
}

/** The heading a file was opened at, or the words it was found by, where `box` shows the file: as `text`, or else as it reads. */
function soughtIn(box: Element, text: string | undefined, { heading, found = [], line }: Seek): Element | undefined {
  if (heading !== undefined) return box.querySelector(`[data-h="${CSS.escape(heading)}"]`) ?? undefined;
  if (found.length === 0) return undefined;
  const marks = box.querySelectorAll("mark.hit");
  return marks[text === undefined || line === undefined ? 0 : marksBefore(text, found, line)] ?? marks[0];
}

const contextFiles = (box: Element): HTMLElement[] => [...box.querySelectorAll<HTMLElement>(".cfile")];

/** The file of `context/` at the top of `box`, whose path is on show. */
const fileOnShow = (box: Element): string | undefined =>
  contextFiles(box).findLast((file) => file.getBoundingClientRect().top <= box.getBoundingClientRect().top + 1)?.dataset.path;

/** What a file holds: its text as it reads or as it is written, or its picture. */
function FileBody({ path, shown, source, found, home, view }: {
  path: string;
  shown: Shown | undefined;
  source: boolean;
  found: readonly string[];
  home: HomeDrawing;
  view: (path: string) => void;
}) {
  const text = textOf(shown, source);
  if (text !== undefined) {
    return (
      <pre class="filetext">
        <Found text={text} found={found} />
      </pre>
    );
  }
  switch (shown?.kind) {
    case "note":
      return <p class="note stepbox">{shown.note}</p>;
    case "empty":
      return <p class="hint">{EMPTY}</p>;
    case "markdown":
      return (
        <div class="prose doc">
          {shown.front !== undefined && <pre class="front">{shown.front}</pre>}
          {shown.doc.map((node, at) => draw(node, at, home))}
        </div>
      );
    case "svg":
    case "picture":
      return (
        <div class="doc">
          <p class="pict whole">
            <button class="pic" type="button" onClick={() => view(path)}>
              <img src={shown.kind === "svg" ? `data:image/svg+xml,${encodeURIComponent(shown.svg)}` : dataOf(shown)} alt={path} />
            </button>
          </p>
        </div>
      );
    default:
      return null;
  }
}

function LinkedFrom({ paths, open }: { paths: readonly string[] | undefined; open: (path: string) => void }) {
  if (paths === undefined || paths.length === 0) return null;
  return (
    <footer class="from">
      <h2 class="label">{LINKED_FROM}</h2>
      {paths.map((path) => (
        <a
          key={path}
          role="link"
          tabIndex={0}
          onClick={() => open(path)}
          onKeyDown={(event) => event.key === "Enter" && open(path)}
        >
          {path}
        </a>
      ))}
    </footer>
  );
}

/** `context/` as one page: each file the agent reads under its path, in the agent's order, then what the agent skips. */
function ContextFiles({ page, source, found, home, view, open }: {
  page: ContextPage;
  source: boolean;
  found: readonly string[];
  home: HomeDrawing;
  view: (path: string) => void;
  open: (path: string) => void;
}) {
  return (
    <>
      {page.files.map((file) => (
        <section key={file.path} class="cfile" data-path={file.path}>
          <h2 class="cpath">
            <span>{file.path}</span>
            <small>{file.sub}</small>
          </h2>
          <FileBody path={file.path} shown={file.shown} source={source} found={file.path === page.at ? found : []} home={home} view={view} />
          <LinkedFrom paths={file.from} open={open} />
        </section>
      ))}
      {page.skipped.length > 0 && (
        <>
          <h2 class="label">
            <span>{skippedFiles(page.skipped.length)}</span>
          </h2>
          <div class="tree">
            {page.skipped.map((row) =>
              row.opens ? (
                <button key={row.path} class="frow" type="button" style="--depth:0" onClick={() => open(row.path)}>
                  <span>{row.name}</span>
                  <small>{row.reason}</small>
                </button>
              ) : (
                <PlainRow key={row.path} name={row.name} depth={0} end={row.reason} />
              ),
            )}
          </div>
        </>
      )}
    </>
  );
}

interface DocViewProps {
  state: ClientState;
  doc: DocLevel;
  file: OpenFile;
  startable: boolean;
  retry: string | undefined;
  backLabel: string;
  back: () => void;
  page: () => void;
  start: () => void;
  open: (path: string, heading?: string) => void;
  view: (path: string) => void;
  setSort: (sort: FolderSort) => void;
  toggleSource: () => void;
}

export function DocView({ state, doc, file, startable, retry, backLabel, back, page, start, open, view, setSort, toggleSource }: DocViewProps) {
  const { shown, context } = doc;
  const { source, seek } = file;
  const found = seek.found ?? [];
  const picture = (node: MdElement): ComponentChild => {
    const src = pictureSrc(state, node.path ?? "");
    return src === undefined ? <span class="gone">{node.alt}</span> : <img src={src} alt={node.alt} width={node.attrs?.width} height={node.attrs?.height} />;
  };
  const home: HomeDrawing = { open: (path, heading) => open(path, heading), picture: { view, image: picture } };
  const writable = shown?.kind === "markdown" || shown?.kind === "svg" || (context !== undefined && context.files.length > 0);
  const scroll = useRef<HTMLDivElement>(null);
  // Where the page last scrolled to: `at` is the file of `context/` it went to there, and `top` where that left it.
  const sought = useRef<{ seek: Seek; source: boolean; at: string | undefined; top: number } | undefined>(undefined);
  // Which file of `context/` was on show when the page was last turned over.
  const turnedAt = useRef<string | undefined>(undefined);
  /** Scroll to where the page was opened at, in the file `path` on the page of `context/`, and say whether that is drawn yet. */
  const seekIn = (box: HTMLElement, path: string | undefined): boolean => {
    const block = seek.heading === undefined ? "center" : "start";
    if (context === undefined) {
      const at = soughtIn(box, textOf(shown, source), seek);
      at?.scrollIntoView({ block });
      return at !== undefined;
    }
    // The files above would push it away as they come in, so it waits for them all.
    if (context.files.length === 0 || context.files.some((each) => each.shown === undefined)) return false;
    const section = contextFiles(box).find((each) => each.dataset.path === path);
    const words = section === undefined || path !== context.at ? undefined : soughtIn(section, textOf(context.files.find((each) => each.path === path)?.shown, source), seek);
    if (words !== undefined) words.scrollIntoView({ block });
    else if (section !== undefined) section.scrollIntoView({ block: "start" });
    else box.scrollTop = 0;
    return true;
  };
  // The page scrolls once to where it was opened at, when that is drawn, and once more when it is turned over.
  useLayoutEffect(() => {
    const box = scroll.current;
    const last = sought.current;
    if (box === null || (last?.seek === seek && last.source === source)) return;
    const at = last?.seek === seek ? turnedAt.current : context?.at;
    if (seekIn(box, at)) sought.current = { seek, source, at, top: box.scrollTop };
  });
  // Pictures and links come in above that place later, and push it away in a browser without scroll anchoring, such as Safari 26. The page goes back to it until the reader scrolls.
  const resized = useRef<() => void>(undefined);
  resized.current = () => {
    const box = scroll.current;
    const last = sought.current;
    if (box === null || last?.seek !== seek || last.source !== source || box.scrollTop !== last.top) return;
    if (seekIn(box, last.at)) sought.current = { ...last, top: box.scrollTop };
  };
  useEffect(() => {
    const column = scroll.current?.firstElementChild;
    if (column == null) return;
    const seen = new ResizeObserver(() => resized.current?.());
    seen.observe(column);
    return () => seen.disconnect();
  }, []);
  const turnOver = (): void => {
    turnedAt.current = scroll.current === null ? undefined : fileOnShow(scroll.current);
    toggleSource();
  };
  return (
    <>
      <Head
        back={back}
        backLabel={backLabel}
        acts={
          <>
            {startable && (
              <button
                class="ib"
                type="button"
                title={newThreadAbout(doc.folder)}
                aria-label={newThreadAbout(doc.folder)}
                onClick={start}
              >
                <Glyph name="plus" />
              </button>
            )}
            {writable && (
              <button
                class="btn"
                type="button"
                aria-pressed={source}
                onClick={turnOver}
              >
                {SOURCE}
              </button>
            )}
          </>
        }
      >
        <div class={`titles pg-${doc.look.pigment}`}>
          <h1 class="path">
            <span>
              <button class="crumb who" type="button" onClick={page}>
                {doc.name}
              </button>
              <span class="dot">·</span>
              <span class="rest">
                {doc.crumbs.map((crumb) => (
                  <span key={crumb.path}>
                    <button
                      class="crumb"
                      type="button"
                      onClick={() => open(crumb.path)}
                    >
                      {crumb.name}
                    </button>
                    <span class="sep">/</span>
                  </span>
                ))}
                {doc.leaf}
                {doc.folder && "/"}
              </span>
            </span>
          </h1>
          <p class="sub">{doc.sub}</p>
        </div>
      </Head>
      <div class="body">
        <div class="scroll" ref={scroll}>
          <div class={`col${context !== undefined ? " ctx" : doc.folder ? " folder" : ""}`}>
            <Notes notes={doc.notes} retry={retry} />
            <FileBody path={doc.path} shown={shown} source={source} found={found} home={home} view={view} />
            {context !== undefined && <ContextFiles page={context} source={source} found={found} home={home} view={view} open={(path) => open(path)} />}
            {doc.folder && context === undefined && (
              <>
                {doc.readme !== undefined && (
                  <div class="prose doc">
                    {doc.readme.doc.map((node, at) => draw(node, at, home))}
                  </div>
                )}
                <h2 class="label">
                  <span>{inFolder(doc.path)}</span>
                  <Orders names={FOLDER_ORDERS} now={file.sort} choose={setSort} />
                </h2>
                <div class="tree">
                  {doc.rows.length === 0 && <p class="none">{EMPTY}</p>}
                  {doc.rows.map((row) =>
                    row.empty ? (
                      <PlainRow key={row.path} name={`${row.name}/`} depth={0} end={EMPTY_FOLDER} />
                    ) : (
                      <button
                        key={row.path}
                        class={`frow${row.folder ? " dir" : ""}`}
                        type="button"
                        style="--depth:0"
                        onClick={() => open(row.path)}
                      >
                        <span class="slot" />
                        <span>{row.folder ? `${row.name}/` : row.name}</span>
                        {row.size !== undefined && <small>{row.size}</small>}
                        {row.when !== undefined && <time>{row.when}</time>}
                        {row.folder && <Glyph name="into" />}
                      </button>
                    ),
                  )}
                </div>
              </>
            )}
            <LinkedFrom paths={doc.from} open={(path) => open(path)} />
          </div>
        </div>
      </div>
    </>
  );
}

export function PictureViewer({ state, path, pictures, go, close }: {
  state: ClientState;
  path: string;
  pictures: readonly string[];
  go: (path: string) => void;
  close: () => void;
}) {
  useEffect(() => state.readFile(path), [state, path]);
  useEffect(() => {
    const pressed = (event: KeyboardEvent): void => {
      const at = pictures.indexOf(path);
      if (event.key === "Escape") close();
      else if (event.key === "ArrowLeft" && at > 0) go(pictures[at - 1] ?? path);
      else if (event.key === "ArrowRight" && at !== -1 && at < pictures.length - 1) go(pictures[at + 1] ?? path);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("keydown", pressed, true);
    return () => document.removeEventListener("keydown", pressed, true);
  }, [path, pictures, go, close]);
  const read = state.model().home.files[path];
  const at = pictures.indexOf(path);
  const src =
    read === undefined || "problem" in read
      ? undefined
      : read.value.kind === "image"
        ? dataOf(read.value)
        : `data:image/svg+xml,${encodeURIComponent(read.value.text)}`;
  return (
    <div class="viewer">
      <header class="head">
        <div class="titles">
          <h1>{path}</h1>
        </div>
        {at > 0 && (
          <button
            class="ib"
            type="button"
            aria-label={CONTROLS.previous}
            onClick={() => go(pictures[at - 1] ?? path)}
          >
            <Glyph name="back" />
          </button>
        )}
        {at !== -1 && at < pictures.length - 1 && (
          <button
            class="ib next"
            type="button"
            aria-label={CONTROLS.next}
            onClick={() => go(pictures[at + 1] ?? path)}
          >
            <Glyph name="back" />
          </button>
        )}
        <button
          class="ib"
          type="button"
          title={CONTROLS.closePicture}
          aria-label={CONTROLS.closePicture}
          onClick={close}
        >
          <Glyph name="close" />
        </button>
      </header>
      <div class="stage">
        {src !== undefined && <img src={src} alt={path} />}
      </div>
    </div>
  );
}
