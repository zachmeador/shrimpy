import type { Message } from "@earendil-works/pi-ai";

export function textOf(content: Message["content"], { between = "", image }: { between?: string; image?: string } = {}): string {
  if (typeof content === "string") return content;
  return content.flatMap((block) => (block.type === "text" ? [block.text] : block.type === "image" && image !== undefined ? [image] : [])).join(between);
}
