/**
 * What a client shows, as plain text and facts, a level at a time: for the
 * state it is given, the agents and rooms, what the open one takes part in,
 * the open agent's page and a file of its home, the open thread with every
 * agent's work and what is still going in it, and the session on show; what is
 * new to the person, how each agent looks, what is not working, what can be
 * written after a slash or an `@` and what comes of it, and every sentence a
 * client says but those that name its keys or gestures, which are its own.
 * Everything that came from another member, an agent or a tool passes through
 * here made harmless for a terminal, so nothing downstream has to trust it,
 * but for an SVG's text, which a client only draws as a picture. It must not
 * know how anything is drawn, or reach the network.
 */
export { foundIn, type Part as FoundPart, termsOf } from "./found.ts";
export { type ContextPage, docLevel, type DocLevel, type DocOptions, type FolderRow, type Shown } from "./doc.ts";
export { filesLevel, type FilesLevel, type FilesOptions, type FoundFile, type FoundLine, type HomeOrder, type HomeRow } from "./home.ts";
export { CONTEXT, linkName, messageLinks } from "./home-links.ts";
export { mentionFits, type MentionLine, mentionsFitting, putMention } from "./mentions.ts";
export { type HomeLinks, markdown, type MarkdownOptions, type Md, type MdElement, type MdTag, slugOf } from "./markdown.ts";
export { type Hit, searchLevel, type SearchLevel } from "./search.ts";
export { type AgentGroup, type AgentsLevel, agentsLevel, type AgentsOptions, type Recent, type Section, type SectionName, SECTIONS, sectionsOf, type Unlisted } from "./agents.ts";
export {
  type CommandLine,
  commandFits,
  commandsFitting,
  commandWord,
  modelFits,
  type ModelLine,
  modelLines,
  modelsFitting,
  modelWord,
  offersModels,
} from "./commands.ts";
export { BRIEF, type LevelOptions, type Row } from "./level.ts";
export { type ListLevel, listLevel, type ListOptions, nothingOpen, tabHolding } from "./list.ts";
export type { Look } from "./look.ts";
export { type Fact, type OnceCard, pageLevel, type PageLevel, type ProcessCard, type TriggerCard } from "./page.ts";
export type { FileRow } from "./files.ts";
export { saidOnce } from "./notes.ts";
export { sessionLevel, type SessionLevel, type SessionOptions, type Side } from "./session.ts";
export {
  type AgentWork,
  type ChatMessageRow,
  type Mention,
  type MessageRow,
  type ReverseWatch,
  type StatusBlock,
  type StillProcess,
  type StillTrigger,
  type StillWatch,
  threadLevel,
  type ThreadLevel,
  type ThreadOptions,
  type ThreadStill,
  type WakeMessageRow,
  type WakeRow,
  withMentions,
} from "./thread.ts";
export type { ImageShown, Step, Work } from "./work.ts";
export {
  type AgentTab,
  agentsTally,
  backgroundCommandsCount,
  browserLabel,
  commandParts,
  EMPTY,
  EMPTY_FOLDER,
  farewellLine,
  FIRED,
  type InFull,
  LABELS,
  lighthouseWords,
  moreCount,
  moreListed,
  NEW_SINCE,
  NEW_SINCE_SHORT,
  nextTry,
  NOT_RUNNING,
  notificationTitle,
  OUT_OF_DATE,
  OUT_OF_DATE_MARK,
  queuedCount,
  queuedLine,
  type QueuedRow,
  reactionsLine,
  READ_ONLY_TAG,
  type SaidPart,
  FOLDER_ORDERS,
  foundFiles,
  foundLines,
  HOME_ORDERS,
  inFolder,
  LATEST_MESSAGES,
  LINKED_FROM,
  SEARCH_PLACEHOLDER,
  skippedFiles,
  SOURCE,
  SOMETHING_NEW,
  thenStart,
  thinkingShown,
  toolCallsShown,
  unreadableJoin,
  windowTitle,
  writeTo,
} from "./words.ts";
