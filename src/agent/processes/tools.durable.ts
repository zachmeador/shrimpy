import { bool, int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import { oneLine } from "../../lib/plain/index.ts";
import { howLong } from "../../lib/time/index.ts";
import { answer, failure, FULL_OUTPUT, type Shell } from "../host/durable.ts";
import { DEFAULT_TAIL_LINES } from "./logs.ts";
import type { ProcessRuntime } from "./manager.durable.ts";
import { DEFAULT_CHECKIN_MS, DEFAULT_SYNC_WAIT_MS } from "./waits.ts";
import * as words from "./words.ts";

/** `bash` and `process` tools installed as one extension. */
export function processTools(runtime: ProcessRuntime, shell: Shell["name"]): Extension {
  const bash = defineTool({
    name: "bash",
    description: words.bashDescription(shell, DEFAULT_SYNC_WAIT_MS, DEFAULT_CHECKIN_MS),
    parameters: obj({
      command: str({ description: words.BASH_COMMAND }),
      background: opt(bool({ description: words.BASH_BACKGROUND })),
    }),
    outputLimits: { retain: "tail" },
    executionMode: "sequential",
    async execute({ command, background }, api, context) {
      if (command.trim() === "") return failure(words.EMPTY_COMMAND);
      const result = await runtime.run(command, background === true, api, context);
      if (result.kind === "backgrounded") {
        const lines = [
          result.auto
            ? words.movedToBackground(DEFAULT_SYNC_WAIT_MS, result.id)
            : words.startedInBackground(result.id),
          words.fullLog(result.logPath),
        ];
        if (result.output.trim() !== "") {
          lines.push("", words.OUTPUT_SO_FAR, result.output.trimEnd());
        }
        lines.push("", words.whileInBackground(result.id));
        return answer(lines.join("\n"));
      }

      const diagnostics =
        result.logPath === undefined
          ? []
          : [{ severity: "info" as const, code: FULL_OUTPUT, message: words.fullOutput(result.logPath) }];
      if (result.exitCode === 0) {
        return {
          output: [{ type: "text", text: result.output }],
          ...(diagnostics.length === 0 ? {} : { diagnostics }),
        };
      }
      return {
        output: [{ type: "text", text: result.output }],
        isError: true,
        diagnostics: [
          ...diagnostics,
          { severity: "error", code: "exit_code", message: words.exitedWith(result.exitCode) },
        ],
      };
    },
  });

  const proc = defineTool({
    name: "process",
    description: words.PROCESS_DESCRIPTION,
    parameters: obj({
      action: oneOf(["list", "read", "input", "kill"] as const, { description: words.PROCESS_ACTION }),
      id: opt(str({ description: words.PROCESS_ID })),
      lines: opt(int({ minimum: 1, maximum: 2000, description: words.processLines(DEFAULT_TAIL_LINES) })),
      text: opt(str({ description: words.PROCESS_TEXT })),
      eof: opt(bool({ description: words.PROCESS_EOF })),
    }),
    executionMode: "sequential",
    async execute({ action, id, lines, text, eof }) {
      switch (action) {
        case "list": {
          const running = await runtime.list();
          if (running.length === 0) return answer(words.NOTHING_RUNNING);
          const now = Date.now();
          const rows = running.map((each) => words.runningRow(each.id, howLong(Math.max(0, now - each.startedAt)), each.threadId, oneLine(each.command)));
          return answer(rows.join("\n"));
        }
        case "read": {
          if (id === undefined || id.trim() === "") return failure(words.ID_TO_READ);
          const found = await runtime.read(id.trim(), lines);
          if (found === undefined) return failure(words.noProcess(id.trim()));
          const body = found.output === "" ? words.NO_OUTPUT_YET : found.output.trimEnd();
          const note = found.truncated ? words.RECENT_TAIL : "";
          return answer(`${body}${note}`);
        }
        case "input": {
          if (id === undefined || id.trim() === "") return failure(words.ID_TO_WRITE);
          if (text === undefined && eof !== true) return failure(words.TEXT_OR_EOF);
          const closing = eof === true;
          const wrote = await runtime.input(id.trim(), { ...(text === undefined ? {} : { text }), eof: closing });
          if ("problem" in wrote) return failure(wrote.problem);
          if (!closing) return answer(words.sentInput(id.trim()));
          return answer(text === undefined ? words.closedInput(id.trim()) : words.sentAndClosed(id.trim()));
        }
        case "kill": {
          if (id === undefined || id.trim() === "") return failure(words.ID_TO_KILL);
          const killed = await runtime.killFromTool(id.trim());
          if ("problem" in killed) return failure(killed.problem);
          const tail = killed.output.trim() === "" ? "" : words.lastOutput(killed.output.trimEnd());
          return answer(words.killed(id.trim(), tail));
        }
      }
    },
  });

  return defineExtension({ name: "processes", tools: [bash, proc] });
}
