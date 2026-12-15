import { type AutocompleteItem, type AutocompleteProvider, visibleWidth } from "@earendil-works/pi-tui";
import { mentionAround } from "../../../contracts/chat/index.ts";
import {
  type CommandLine,
  commandFits,
  commandsFitting,
  commandWord,
  type MentionLine,
  mentionFits,
  mentionsFitting,
  modelFits,
  type ModelLine,
  modelsFitting,
  modelWord,
  offersModels,
  putMention,
} from "../../view/index.ts";

/** An item that offers a model, as no item of the list of commands does. */
interface ModelItem extends AutocompleteItem {
  model: true;
}
const isModel = (item: AutocompleteItem): item is ModelItem => "model" in item;

/** An item that offers an agent to mention. */
interface MentionItem extends AutocompleteItem {
  mention: true;
}
const isMention = (item: AutocompleteItem): item is MentionItem => "mention" in item;

export interface CompletionOptions {
  /** The commands that can be written where the person is. Asked each time, since which there are depends on where they are writing. */
  commands: () => CommandLine[];
  /** The agents that `@` offers where the person is. Asked each time, as the commands are. */
  mentionable: () => MentionLine[];
  /** What `/model ` offers: `default` and the models the agent can use. Undefined when there are none to offer. Asked each time the list needs them. */
  models: () => Promise<ModelLine[] | undefined>;
}

/** The text of the first line before the cursor, if the cursor is on the first line, which is the only one a command is written in. */
const firstLineBefore = (lines: string[], cursorLine: number, cursorCol: number): string | undefined =>
  cursorLine === 0 ? (lines[0] ?? "").slice(0, cursorCol) : undefined;

/** The models, as items of one column: the list cuts a first column at 30 characters, and a model is written longer than that. */
function modelItems(lines: ModelLine[]): ModelItem[] {
  const widest = Math.max(...lines.map((each) => visibleWidth(each.value)));
  return lines.map((each) => ({
    value: each.value,
    label: `${each.value}${" ".repeat(widest - visibleWidth(each.value) + 2)}${each.line}`,
    model: true,
  }));
}

const mentionItem = (each: MentionLine): MentionItem => ({ value: each.name, label: each.name, ...(each.line === "" ? {} : { description: each.line }), mention: true });

/**
 * The editor's list: while the text starts with a slash and the cursor is
 * still in its first word, the commands that word could become, each with what
 * it does, and once `/model` and a space are typed, `default` and the models
 * the agent can use; and after an `@` anywhere, the agents of the room, as the
 * views say which fit what is typed. The editor's own provider also completes
 * paths on the machine the terminal runs on, which is not where an agent
 * lives.
 */
export function completions(options: CompletionOptions): AutocompleteProvider {
  return {
    async getSuggestions(lines, cursorLine, cursorCol) {
      const before = firstLineBefore(lines, cursorLine, cursorCol);
      const word = before === undefined ? undefined : commandWord(before);
      if (word !== undefined) {
        const matches = commandsFitting(word, options.commands());
        if (matches.length === 0) return null;
        return { prefix: word, items: matches.map((command) => ({ value: command.name, label: command.name, description: command.line })) };
      }

      const typed = before === undefined ? undefined : modelWord(before);
      if (before !== undefined && typed !== undefined && offersModels(options.commands())) {
        const offered = await options.models();
        const fitting = offered === undefined ? [] : modelsFitting(typed, offered);
        if (fitting.length === 0) return null;
        return { prefix: before.trimStart(), items: modelItems(fitting) };
      }

      const mention = mentionAround(lines[cursorLine] ?? "", cursorCol);
      const fitting = mention === undefined ? [] : mentionsFitting(mention.typed, options.mentionable());
      if (mention === undefined || fitting.length === 0) return null;
      return { prefix: mention.typed, items: fitting.map(mentionItem) };
    },
    // The editor hands back what was typed when it made the list, and keys that arrive together can change the text before the list is made again, so what is there now decides.
    applyCompletion(lines, cursorLine, cursorCol, item) {
      const unchanged = { lines, cursorLine, cursorCol };
      const line = lines[cursorLine] ?? "";
      const changed = (text: string, cursor: number) => ({ lines: lines.map((each, index) => (index === cursorLine ? text : each)), cursorLine, cursorCol: cursor });
      if (isMention(item)) {
        const typed = mentionAround(line, cursorCol);
        const here = options.mentionable().some((each) => each.name === item.value);
        if (typed === undefined || !here || !mentionFits(item.value, typed.typed)) return unchanged;
        const put = putMention(line, typed, item.value);
        return changed(put.text, put.cursor);
      }
      const before = firstLineBefore(lines, cursorLine, cursorCol);
      const model = isModel(item);
      const typed = before === undefined ? undefined : model ? modelWord(before) : commandWord(before);
      if (typed === undefined || !(model ? modelFits(item.value, typed) : commandFits(item.value, typed))) return unchanged;
      const start = cursorCol - typed.length;
      return changed(`${line.slice(0, start)}${item.value}${line.slice(cursorCol)}`, start + item.value.length);
    },
  };
}
