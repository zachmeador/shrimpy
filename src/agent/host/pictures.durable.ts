import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { DEFAULT_IMAGE_LIMITS, type ImageLimits, type ImageProcessor } from "@earendil-works/pi-durable/tools";
import type { HomePicture } from "../../contracts/agent/index.ts";
import { codeOf } from "../../lib/files/index.ts";
import { pictureOf } from "../../lib/pictures/index.ts";
import { type Picture, unshownPicture } from "../inputs/index.ts";

/**
 * Pictures as a model is shown them, and as thumbnails for whoever looks at
 * the home: turned upright, scaled and encoded to fit what every provider
 * takes, or a thumbnail's size, by Pi's processor, which works in a thread of
 * its own while it has pictures to do. Pi's `read` uses the same one.
 */
export interface Pictures {
  readonly processor: ImageProcessor;
  /**
   * A picture from the home as a model is shown it, or the line shown in its
   * place when it is gone, can't be read or prepared, or isn't a picture the
   * processor takes. It never rejects.
   */
  show(picture: Picture): Promise<ImageContent | TextContent>;
  /** The picture `bytes` are, made as a model is shown it, for a picture too large to send as it is, as a PNG or a JPEG, or `undefined` when it can't be prepared. It never rejects. */
  preview(bytes: Uint8Array, mediaType: string): Promise<HomePicture | undefined>;
  /** The picture `bytes` are, made small to fit a thumbnail, as a PNG or a JPEG, or `undefined` when it can't be prepared. It never rejects. */
  thumbnail(bytes: Uint8Array, mediaType: string): Promise<HomePicture | undefined>;
}

const THUMBNAIL: ImageLimits = { maxWidth: 320, maxHeight: 320, maxBytes: 100_000 };

export function openPictures(home: string, processor: ImageProcessor): Pictures {
  return {
    processor,
    async show(picture) {
      const unshown = (why: Parameters<typeof unshownPicture>[1]): TextContent => ({ type: "text", text: unshownPicture(picture, why) });
      let bytes: Buffer;
      try {
        bytes = await readFile(join(home, picture.path));
      } catch (error) {
        return unshown(codeOf(error) === "ENOENT" ? "gone" : "unreadable");
      }
      const found = pictureOf(new Uint8Array(bytes));
      if (found === undefined) return unshown("unfit");
      try {
        const prepared = await processor.prepare(new Uint8Array(bytes), found.mediaType, DEFAULT_IMAGE_LIMITS);
        return prepared === undefined ? unshown("unfit") : { type: "image", data: prepared.data, mimeType: prepared.mimeType };
      } catch {
        return unshown("unreadable");
      }
    },
    async preview(bytes, mediaType) {
      try {
        const made = await processor.prepare(bytes, mediaType === "image/jpeg" ? mediaType : "image/png", DEFAULT_IMAGE_LIMITS);
        return made === undefined ? undefined : { mediaType: made.mimeType, data: made.data };
      } catch {
        return undefined;
      }
    },
    async thumbnail(bytes, mediaType) {
      try {
        const made = await processor.prepare(bytes, mediaType === "image/jpeg" ? mediaType : "image/png", THUMBNAIL);
        return made === undefined ? undefined : { mediaType: made.mimeType, data: made.data };
      } catch {
        return undefined;
      }
    },
  };
}
