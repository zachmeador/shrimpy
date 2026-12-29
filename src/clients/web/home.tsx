import type { FilesLevel, FoundFile, HomeOrder, HomeRow } from "../view/index.ts";
import { EMPTY, foundFiles, foundLines, HOME_ORDERS, LABELS } from "../view/index.ts";
import type { Seek } from "./browse.tsx";
import { Glyph } from "./marks.tsx";
import { Found } from "./prose.tsx";
import { Notes } from "./thread.tsx";
import { openFolderPage, toggleFolderTitle } from "./words.ts";

export function Orders<T extends string>({ names, now, choose }: { names: readonly T[]; now: T; choose: (name: T) => void }) {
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

/**
 * A row that opens nothing. iOS hands a tap on something that can't be clicked
 * to the nearest thing that can, which here is the row above or below, so the
 * row has a click handler of its own that does nothing.
 */
export function PlainRow({ name, depth, end }: { name: string; depth: number; end: string | undefined }) {
  return (
    <p class="frow other" style={`--depth:${String(depth)}`} onClick={() => undefined}>
      <span class="slot" />
      <span>{name}</span>
      {end !== undefined && <time>{end}</time>}
    </p>
  );
}

function TreeRow({ row, current, toggle, open }: { row: HomeRow; current: readonly string[]; toggle: (path: string) => void; open: (path: string) => void }) {
  const indent = `--depth:${String(row.depth)}`;
  switch (row.kind) {
    case "folder":
      return (
        <div
          class="frow dir"
          style={indent}
          aria-current={current.includes(`${row.path}/`)}
        >
          <button
            class="fold"
            type="button"
            aria-expanded={row.open}
            aria-label={toggleFolderTitle(row.name, row.open)}
            onClick={() => toggle(row.path)}
          >
            <Glyph name="fold" />
            <span>{row.name}/</span>
          </button>
          <button
            class="go"
            type="button"
            title={openFolderPage(row.name)}
            aria-label={openFolderPage(row.name)}
            onClick={() => open(`${row.path}/`)}
          >
            <Glyph name="into" />
          </button>
        </div>
      );
    case "context":
      return (
        <button
          class="frow dir"
          type="button"
          style={indent}
          aria-current={current.includes(`${row.path}/`)}
          onClick={() => open(`${row.path}/`)}
        >
          <span class="slot" />
          <span>{row.name}/</span>
          {row.end !== undefined && <time>{row.end}</time>}
        </button>
      );
    case "empty":
      return <PlainRow name={`${row.name}/`} depth={row.depth} end={row.end} />;
    case "file":
      return (
        <button
          class="frow"
          type="button"
          style={indent}
          aria-current={current.includes(row.path)}
          onClick={() => open(row.path)}
        >
          <span class="slot" />
          <span>{row.name}</span>
          {row.end !== undefined && <time>{row.end}</time>}
        </button>
      );
    case "other":
      return <PlainRow name={row.name} depth={row.depth} end={row.end} />;
    case "none":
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
  /** The path of the page that is open, and of the file it was opened at, which is another one on the page of `context/`. */
  current: readonly string[];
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
                current={current.includes(file.path)}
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
              current={current.includes(file.path)}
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
