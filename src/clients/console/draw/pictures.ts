import { getCapabilities, Image, type ImageProtocol } from "@earendil-works/pi-tui";
import type { HomeIndex } from "../../../contracts/agent/index.ts";
import { pictureOf } from "../../../lib/pictures/index.ts";
import { agentNameOf, type ClientState, sessionPictureKey } from "../../state/index.ts";
import type { FileRow, ImageShown, SessionLevel } from "../../view/index.ts";
import { nameFor, revealHere } from "./machine.ts";
import type { FileDrawing, ImageDrawing } from "./steps.ts";

interface Box {
  columns: number;
  rows: number;
}

const IN_A_THREAD: Box = { columns: 40, rows: 10 };
const IN_A_VIEW: Box = { columns: 28, rows: 6 };

const ON_ITS_OWN: Box = { columns: 72, rows: 24 };

const KEPT_CHARACTERS = 128 * 1024 * 1024;

interface PictureBytes {
  mediaType: string;
  bytes: Uint8Array;
}

type Kept = | { state: "fetching" } | { state: "none" } | { state: "ready"; image: Image; characters: number };

const drawable = (protocol: NonNullable<ImageProtocol>, mediaType: string): boolean =>
  protocol === "kitty" ? mediaType === "image/png" : mediaType.startsWith("image/");

export class Pictures {
  readonly #kept = new Map<string, Kept>();
  readonly #ready: () => void;
  #queue: Promise<void> = Promise.resolve();
  #characters = 0;

  constructor(ready: () => void) {
    this.#ready = ready;
  }

  lines(key: string, box: Box, width: number, fetch: () => Promise<PictureBytes | undefined>, mediaType?: string): readonly string[] | undefined {
    const protocol = getCapabilities().images;
    if (protocol === null || (mediaType !== undefined && !drawable(protocol, mediaType))) return undefined;
    const kept = this.#kept.get(key);
    if (kept === undefined) {
      this.#fetch(key, protocol, box, fetch);
      return undefined;
    }
    if (kept.state !== "ready") return undefined;
    this.#kept.delete(key);
    this.#kept.set(key, kept);
    return kept.image.render(width);
  }

  #fetch(key: string, protocol: NonNullable<ImageProtocol>, box: Box, fetch: () => Promise<PictureBytes | undefined>): void {
    this.#kept.set(key, { state: "fetching" });
    this.#queue = this.#queue.then(() => this.#take(key, protocol, box, fetch)).catch(() => void this.#kept.set(key, { state: "none" }));
  }

  async #take(key: string, protocol: NonNullable<ImageProtocol>, box: Box, fetch: () => Promise<PictureBytes | undefined>): Promise<void> {
    const fetched = await fetch();
    if (fetched === undefined || !drawable(protocol, fetched.mediaType)) {
      this.#kept.set(key, { state: "none" });
      return;
    }
    const data = Buffer.from(fetched.bytes).toString("base64");
    const picture = pictureOf(fetched.bytes);
    const size = picture === undefined ? undefined : { widthPx: picture.width, heightPx: picture.height };
    const image = new Image(data, fetched.mediaType, { fallbackColor: (text) => text }, { maxWidthCells: box.columns, maxHeightCells: box.rows }, size);
    this.#kept.set(key, { state: "ready", image, characters: data.length });
    this.#characters += data.length;
    for (const [other, each] of this.#kept) {
      if (this.#characters <= KEPT_CHARACTERS) break;
      if (each.state !== "ready" || other === key) continue;
      this.#kept.delete(other);
      this.#characters -= each.characters;
    }
    this.#ready();
  }
}

export function fileDrawing(state: ClientState, pictures: Pictures, where: "thread" | "view" = "thread"): FileDrawing {
  const box = where === "view" ? IN_A_VIEW : IN_A_THREAD;
  return {
    picture: (file, width) =>
      pictures.lines(
        `file ${where} ${file.attachment.id}`,
        box,
        width,
        async () => {
          const fetched = await state.fetchFile(file.attachment);
          return "value" in fetched ? { mediaType: file.attachment.mediaType, bytes: fetched.value } : undefined;
        },
        file.attachment.mediaType,
      ),
    open: (file: FileRow) => {
      void state.fetchFile(file.attachment).then(async (fetched) => {
        if ("problem" in fetched) state.note({ kind: "not-fetched", name: file.attachment.name, agent: undefined, problem: fetched.problem });
        else await revealHere(file.attachment.name, fetched.value).catch(() => undefined);
      });
    },
  };
}

export function imageDrawing(state: ClientState, pictures: Pictures, session: SessionLevel, threadId: string | undefined): ImageDrawing {
  const fetch = async (at: NonNullable<ImageShown["at"]>): Promise<PictureBytes | undefined> => {
    const got = await state.sessionImage(session.agent, at.entry, at.index);
    return "value" in got ? { mediaType: got.value.mediaType, bytes: got.value.data } : undefined;
  };
  return {
    lines: (image, width) => {
      const { at } = image;
      if (at === null) return undefined;
      return pictures.lines(sessionPictureKey(session.agent, threadId, at.entry, at.index), IN_A_VIEW, width, () => fetch(at));
    },
    open: (image) => {
      const { at } = image;
      if (at === null) return;
      void state.sessionImage(session.agent, at.entry, at.index).then(async (got) => {
        if ("problem" in got) {
          state.note({ kind: "not-fetched", name: undefined, agent: agentNameOf(state.model(), session.agent), problem: got.problem });
        } else await revealHere(nameFor("picture", got.value.mediaType), got.value.data).catch(() => undefined);
      });
    },
  };
}

export function homePicture(state: ClientState, pictures: Pictures): (path: string, width: number) => readonly string[] | undefined {
  const changes = new WeakMap<object, Map<string, number>>();
  const changedOf = (index: HomeIndex, path: string): number | undefined => {
    let changed = changes.get(index);
    if (changed === undefined) {
      changed = new Map(index.files.map((file) => [file.path, file.changed]));
      changes.set(index, changed);
    }
    return changed.get(path);
  };
  return (path, width) => {
    const { home, open } = state.model();
    const file = home.files[path];
    const thumbnail = home.thumbnails[path];
    const whole = file !== undefined && "value" in file && file.value.kind === "image" ? file.value : undefined;
    const picture = whole ?? (thumbnail !== undefined && "value" in thumbnail ? thumbnail.value : undefined);
    if (open.list?.kind !== "agent" || picture === undefined) return undefined;
    const changed = home.index !== undefined && "value" in home.index ? changedOf(home.index.value, path) : undefined;
    return pictures.lines(
      `home ${open.list.id} ${whole === undefined ? "thumbnail" : "whole"} ${String(changed ?? "")} ${path}`,
      whole === undefined ? IN_A_THREAD : ON_ITS_OWN,
      width,
      () => Promise.resolve({ mediaType: picture.mediaType, bytes: Buffer.from(picture.data, "base64") }),
      picture.mediaType,
    );
  };
}
