export const withoutHarness = (text: string): string => text.replace(/\n?<harness>[\s\S]*<\/harness>\s*$/, "");
