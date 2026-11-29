import { type Attachment, isPicture } from "../../contracts/chat/index.ts";
import { oneLine } from "../../lib/plain/index.ts";
import { sizeWords } from "../../lib/text/index.ts";

/** A file that came with a message: what chat has of it, to fetch it by, and its name and size as a person reads them. */
export interface FileRow {
  attachment: Attachment;
  name: string;
  size: string;
}

/** A file formatted for display in a thread or Watch view. */
export const fileRow = (attachment: Attachment): FileRow => ({
  attachment,
  name: oneLine(attachment.name),
  size: sizeWords(attachment.size),
});

/** Split a message's attachments into pictures and other files, preserving order within each group. */
export function splitFiles(attachments: readonly Attachment[]): { pictures: FileRow[]; files: FileRow[] } {
  const pictures: FileRow[] = [];
  const files: FileRow[] = [];
  for (const attachment of attachments) {
    (isPicture(attachment) ? pictures : files).push(fileRow(attachment));
  }
  return { pictures, files };
}
