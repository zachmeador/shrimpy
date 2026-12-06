import type { Message } from "@earendil-works/pi-ai";

export const withoutHarness = (text: string): string => text.replace(/\n?<harness>[\s\S]*<\/harness>\s*$/, "");

export function textOf(content: Message["content"], { between = "", image }: { between?: string; image?: string } = {}): string {
  if (typeof content === "string") return content;
  return content.flatMap((block) => (block.type === "text" ? [block.text] : block.type === "image" && image !== undefined ? [image] : [])).join(between);
}
