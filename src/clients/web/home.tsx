import type { ComponentChild } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { ClientState } from "../state/index.ts";
import type { DocLevel, FilesLevel, FoundFile, HomeOrder, HomeRow, MdElement } from "../view/index.ts";
import { EMPTY, FOLDER_ORDERS, foundFiles, foundIn, foundLines, HOME_ORDERS, inFolder, LABELS, LINKED_FROM, SOURCE } from "../view/index.ts";
import type { FolderSort, OpenFile, Seek } from "./browse.tsx";
import { Glyph } from "./marks.tsx";
import { draw, Found } from "./prose.tsx";
import { Head, Notes } from "./thread.tsx";
import { backFrom, backTo, CONTROLS, newThreadAbout, openFolderPage, toggleFolderTitle } from "./words.ts";

function Orders<T extends string>({ names, now, choose }: { names: readonly T[]; now: T; choose: (name: T) => void }) {
  return (
    <span class="orders">
      {names.map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={now === name}
          onClick={() => choose(name)}
        >
          {name}
        </button>
      ))}
    </span>
  );
}

function TreeRow({ row, current, toggle, open }: { row: HomeRow; current: string | undefined; toggle: (path: string) => void; open: (path: string) => void }) {
  const indent = `--depth:${String(row.depth)}`;
  switch (row.kind) {
    case "folder":
      return (
        <div
          class="frow dir"
          style={indent}
          aria-current={current === `${row.path}/`}
        >
          <button
            class="tw"
            type="button"
            aria-expanded={row.open}
            aria-label={toggleFolderTitle(row.name, row.open)}
            onClick={() => toggle(row.path)}
          >
            <Glyph name="fold" />
          </button>
          <button
            class="nm"
            type="button"
            title={openFolderPage(row.name)}
            onClick={() => open(`${row.path}/`)}
          >
            {row.name}/
          </button>
        </div>
      );
    case "file":
      return (
        <button
          class="frow"
          type="button"
          style={indent}
          aria-current={current === row.path}
          onClick={() => open(row.path)}
        >
          <span class="slot" />
          <span>{row.name}</span>
          {row.when !== undefined && <time>{row.when}</time>}
        </button>
      );
    case "other":
      return (
        <p class="frow other" style={indent}>
          <span class="slot" />
          <span>{row.name}</span>
        </p>
      );
    case "empty":
      return (
        <p class="none" style={indent}>
          {EMPTY}
        </p>
      );
    case "note":
      return <p class="note stepbox">{row.name}</p>;
  }
}

function FileRow({ file, current, terms, open }: { file: FoundFile; current: boolean; terms: readonly string[]; open: () => void }) {
  return (
    <button class="hrow" type="button" aria-current={current} onClick={open}>
      <span class="h-title">
        <Found text={file.name} found={terms} />
      </span>
      <time>{file.when}</time>
      <span class="h-sub">
        {file.folder === "" ? LABELS.home : file.folder}
      </span>
    </button>
  );
}

interface FilesTabProps {
  files: FilesLevel;
  order: HomeOrder;
  current: string | undefined;
  retry: string | undefined;
  type: (query: string) => void;
  setOrder: (order: HomeOrder) => void;
  toggle: (path: string) => void;
  open: (path: string, seek?: Seek) => void;
}

export function FilesTab({ files, order, current, retry, type, setOrder, toggle, open }: FilesTabProps) {
  const first = files.files[0]?.path ?? files.lines[0]?.path;
  return (
    <>
      {files.running && (
        <div class="finder">
          <label class="find-box stepbox">
            <Glyph name="find" />
            <input
              class="find"
              type="search"
              enterkeyhint="search"
              autocomplete="off"
              spellcheck={false}
              value={files.query}
              placeholder={files.field}
              aria-label={files.field}
              onInput={(event) => type(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && first !== undefined) {
                  event.preventDefault();
                  open(first, { found: files.terms, line: files.files.length === 0 ? files.lines[0]?.line : undefined });
                } else if (event.key === "Escape" && files.query !== "") {
                  event.preventDefault();
                  event.stopPropagation();
                  type("");
                }
              }}
            />
          </label>
        </div>
      )}
      <div class="body">
        <div class="scroll hrows">
          <Notes notes={files.notes} retry={retry} />
          {files.said !== undefined && <p class="hint">{files.said}</p>}
          {files.running && files.terms.length === 0 && (
            <h2 class="label">
              <span>{LABELS.home}</span>
              <Orders names={HOME_ORDERS} now={order} choose={setOrder} />
            </h2>
          )}
          {order === "tree" && files.tree.length > 0 && (
            <div class="tree">
              {files.tree.map((row) => (
                <TreeRow
                  key={`${row.kind} ${row.path}`}
                  row={row}
                  current={current}
                  toggle={toggle}
                  open={(path) => open(path)}
                />
              ))}
            </div>
          )}
          {order === "changed" &&
            files.changed.map((file) => (
              <FileRow
                key={file.path}
                file={file}
                current={current === file.path}
                terms={[]}
                open={() => open(file.path)}
              />
            ))}
          {files.files.length > 0 && (
            <h2 class="label">{foundFiles(files.files.length)}</h2>
          )}
          {files.files.map((file) => (
            <FileRow
              key={file.path}
              file={file}
              current={current === file.path}
              terms={files.terms}
              open={() => open(file.path, { found: files.terms })}
            />
          ))}
          {files.lines.length > 0 && (
            <h2 class="label">{foundLines(files.lines.length)}</h2>
          )}
          {files.lines.map((line) => (
            <button
              key={`${line.path} ${String(line.line)}`}
              class="hrow"
              type="button"
              onClick={() => open(line.path, { found: files.terms, line: line.line })}
            >
              <span class="h-title">
                <Found text={line.text} found={files.terms} />
              </span>
              <span class="h-sub">{line.path}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

const dataOf = (picture: { mediaType: string; data: string }): string =>
  `data:${picture.mediaType};base64,${picture.data}`;

export function pictureSrc(state: ClientState, path: string): string | undefined {
  const { home } = state.model();
  const whole = /\.(svg|avif)$/i.test(path);
  const read = whole ? home.files[path] : home.thumbnails[path];
  if (read === undefined || "problem" in read) return undefined;
  const value = read.value as { kind?: string; mediaType?: string; data?: string; text?: string };
  if (value.kind === "text" && value.text !== undefined) return `data:image/svg+xml,${encodeURIComponent(value.text)}`;
  return value.mediaType !== undefined && value.data !== undefined ? dataOf({ mediaType: value.mediaType, data: value.data }) : undefined;
}

interface DocViewProps {
  state: ClientState;
  doc: DocLevel;
  file: OpenFile;
  startable: boolean;
  retry: string | undefined;
  from: string | undefined;
  back: () => void;
  page: () => void;
  start: () => void;
  open: (path: string, heading?: string) => void;
  view: (path: string) => void;
  setSort: (sort: FolderSort) => void;
  toggleSource: () => void;
}

const textOf = (shown: DocLevel["shown"], source: boolean): string | undefined => {
  if (shown?.kind === "text") return shown.text;
  if (!source) return undefined;
  return shown?.kind === "markdown" || shown?.kind === "svg" ? shown.source : undefined;
};

const nameOf = (path: string): string => (path === "" ? LABELS.home : `${path.replace(/\/$/, "").split("/").at(-1) ?? path}${path.endsWith("/") ? "/" : ""}`);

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

export function DocView({ state, doc, file, startable, retry, from, back, page, start, open, view, setSort, toggleSource }: DocViewProps) {
  const { shown } = doc;
  const { source, found } = file;
  const picture = (node: MdElement): ComponentChild => {
    const src = pictureSrc(state, node.path ?? "");
    return src === undefined ? <span class="gone">{node.alt}</span> : <img src={src} alt={node.alt} width={node.attrs?.width} height={node.attrs?.height} />;
  };
  const home = { open: (path: string, heading: string | undefined) => open(path, heading), picture: { view, image: picture } };
  const writable = shown?.kind === "markdown" || shown?.kind === "svg";
  const text = textOf(shown, source);
  const scroll = useRef<HTMLDivElement>(null);
  const sought = useRef<OpenFile | undefined>(undefined);
  useEffect(() => {
    const box = scroll.current;
    if (box === null || sought.current === file || (file.heading === undefined && found.length === 0)) return;
    const marks = box.querySelectorAll("mark.hit");
    const at =
      file.heading !== undefined
        ? box.querySelector(`[data-h="${CSS.escape(file.heading)}"]`)
        : (marks[text === undefined || file.line === undefined ? 0 : marksBefore(text, found, file.line)] ?? marks[0]);
    if (!(at instanceof HTMLElement)) return;
    sought.current = file;
    at.scrollIntoView({ block: file.heading === undefined ? "center" : "start" });
  });
  return (
    <>
      <Head
        back={back}
        backLabel={from === undefined ? backFrom("files", doc.name) : backTo(nameOf(from))}
        always={from !== undefined}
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
                onClick={toggleSource}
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
          <div class={`col${doc.folder ? " folder" : ""}`}>
            <Notes notes={doc.notes} retry={retry} />
            {shown?.kind === "note" && <p class="note stepbox">{shown.note}</p>}
            {doc.folder && (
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
                  {doc.rows.map((row) => (
                    <button
                      key={row.path}
                      class={`frow${row.folder ? " dir" : ""}`}
                      type="button"
                      style="--depth:0"
                      onClick={() => open(row.path)}
                    >
                      {row.folder ? (
                        <Glyph name="fold" />
                      ) : (
                        <span class="slot" />
                      )}
                      <span>{row.folder ? `${row.name}/` : row.name}</span>
                      {row.size !== undefined && <small>{row.size}</small>}
                      {row.when !== undefined && <time>{row.when}</time>}
                    </button>
                  ))}
                </div>
              </>
            )}
            {text !== undefined && (
              <pre class="filetext">
                <Found text={text} found={found} />
              </pre>
            )}
            {shown?.kind === "markdown" && !source && (
              <div class="prose doc">
                {shown.front !== undefined && (
                  <pre class="front">{shown.front}</pre>
                )}
                {shown.doc.map((node, at) => draw(node, at, home))}
              </div>
            )}
            {shown?.kind === "svg" && !source && (
              <p class="pict whole">
                <button
                  class="pic"
                  type="button"
                  onClick={() => view(doc.path)}
                >
                  <img
                    src={`data:image/svg+xml,${encodeURIComponent(shown.svg)}`}
                    alt={doc.leaf}
                  />
                </button>
              </p>
            )}
            {shown?.kind === "picture" && (
              <p class="pict whole">
                <button
                  class="pic"
                  type="button"
                  onClick={() => view(doc.path)}
                >
                  <img src={dataOf(shown)} alt={doc.leaf} />
                </button>
              </p>
            )}
            {shown?.kind === "empty" && <p class="hint">{EMPTY}</p>}
            {doc.from !== undefined && doc.from.length > 0 && (
              <footer class="from">
                <h2 class="label">{LINKED_FROM}</h2>
                {doc.from.map((path) => (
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
            )}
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
