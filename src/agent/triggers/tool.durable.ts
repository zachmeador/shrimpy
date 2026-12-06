import type { Context } from "@earendil-works/chord/context";
import { defineExtension, defineTool, type Extension, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { describeSchedule, type OnceTrigger, type TriggerSummary } from "../../contracts/agent/index.ts";
import { isThreadId } from "../../contracts/chat/index.ts";
import {
  draftTrigger,
  NoTriggerError,
  removeTrigger,
  saveTrigger,
  switchTrigger,
  type TriggerCheck,
  TriggerFileError,
} from "../../contracts/agent/node.ts";
import { asError } from "../../lib/errors/index.ts";
import { isRefusal } from "../../lib/refusal/index.ts";
import { answer, failure } from "../host/durable.ts";
import type { Place } from "../inputs/index.ts";
import { threadOfSession } from "../records/durable.ts";
import type { OnceScheduled } from "./once.durable.ts";
import { readWhen } from "./when.ts";
import * as words from "./words.ts";

/** Maximum characters in a one-shot trigger's prompt. */
const MAX_ONCE_PROMPT = 4_000;

export interface TriggerToolRuntime {
  home: string;
  triggerCheck: TriggerCheck;
  listStanding(): Promise<TriggerSummary[]>;
  listOnce(): Promise<OnceTrigger[]>;
  scheduleOnce(
    api: ToolExecutionApi,
    target: { threadId: string; channelId: string; place?: Place },
    request: { askedAt: number; due: number; prompt: string },
    at: Context,
  ): Promise<OnceScheduled>;
  cancelOnce(id: string): Promise<void>;
  channelOf(threadId: string, signal: AbortSignal): Promise<{ channelId: string; place?: Place } | { problem: string }>;
  reloadFiles(): Promise<void>;
}

/** Build the unified `trigger` tool extension. */
export function triggerTool(runtime: TriggerToolRuntime): Extension {
  const tool = defineTool({
    name: "trigger",
    description: words.TRIGGER_DESCRIPTION,
    parameters: obj({
      action: oneOf(["add", "list", "pause", "resume", "remove"] as const, { description: words.TRIGGER_ACTION }),
      name: opt(str({ description: words.TRIGGER_NAME })),
      in: opt(str({ description: words.TRIGGER_IN })),
      at: opt(str({ description: words.TRIGGER_AT })),
      every: opt(str({ description: words.TRIGGER_EVERY })),
      cron: opt(str({ description: words.TRIGGER_CRON })),
      timezone: opt(str({ description: words.TRIGGER_TIMEZONE })),
      prompt: opt(str({ description: words.TRIGGER_PROMPT })),
      thread: opt(str({ description: words.TRIGGER_THREAD })),
      overlap: opt(oneOf(["skip", "allow"] as const, { description: words.TRIGGER_OVERLAP })),
      check: opt(str({ description: words.TRIGGER_CHECK })),
      when: opt(oneOf(["changed", "output", "always"] as const, { description: words.TRIGGER_WHEN })),
      then: opt(oneOf(["wake", "note"] as const, { description: words.TRIGGER_THEN })),
      timeout: opt(str({ description: words.TRIGGER_TIMEOUT })),
    }),
    executionMode: "sequential",
    async execute(args, api, context) {
      switch (args.action) {
        case "list":
          return handleList(runtime);
        case "add":
          return handleAdd(args, runtime, api, context);
        case "pause":
        case "resume":
          return handleSwitch(args.name, args.action === "resume", runtime);
        case "remove":
          return handleRemove(args.name, runtime);
      }
    },
  });

  return defineExtension({ name: "trigger-tool", tools: [tool] });
}

async function handleList(runtime: TriggerToolRuntime) {
  const [standing, once] = await Promise.all([runtime.listStanding(), runtime.listOnce()]);
  if (standing.length === 0 && once.length === 0) return answer(words.NO_TRIGGERS);
  const lines: string[] = [];
  if (standing.length > 0) {
    lines.push(words.STANDING_TRIGGERS);
    for (const t of standing) {
      const state = t.on ? words.ON : words.OFF;
      const target = t.thread === null ? words.breadcrumb(t.name) : words.inThread(t.thread);
      const next = t.next === null ? words.PAUSED : words.nextAt(t.next);
      lines.push(`- ${t.name} (${state}, ${describeSchedule(t.schedule)}, ${target}, ${next})`);
    }
  }
  if (once.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push(words.ONCE_TRIGGERS);
    for (const o of once) {
      lines.push(words.onceRow(o.id, o.due, o.threadId, o.prompt));
    }
  }
  return answer(lines.join("\n"));
}

async function handleAdd(
  args: {
    name?: string;
    in?: string;
    at?: string;
    every?: string;
    cron?: string;
    timezone?: string;
    prompt?: string;
    thread?: string;
    overlap?: "skip" | "allow";
    check?: string;
    when?: "changed" | "output" | "always";
    then?: "wake" | "note";
    timeout?: string;
  },
  runtime: TriggerToolRuntime,
  api: ToolExecutionApi,
  context: Context,
) {
  const isOnce = args.in !== undefined || args.at !== undefined;
  const isRecurring = args.every !== undefined || args.cron !== undefined;
  if (isOnce && isRecurring) {
    return failure(words.NOT_BOTH);
  }
  if (!isOnce && !isRecurring) {
    return failure(words.SAY_WHEN);
  }

  const current = await threadOfSession(api, api.conversationId, context);

  if (isOnce) {
    if (args.check !== undefined || args.then !== undefined || args.when !== undefined || args.overlap !== undefined) {
      return failure(words.RECURRING_ONLY);
    }
    const prompt = (args.prompt ?? "").trim();
    if (prompt === "") return failure(words.NO_PROMPT);
    if (prompt.length > MAX_ONCE_PROMPT) {
      return failure(words.promptTooLong(prompt.length, MAX_ONCE_PROMPT));
    }
    const askedAt = (await api.memo<number>("askedAt", context)) ?? (await api.memo("askedAt", Date.now(), context));
    const when = readWhen({ in: args.in, at: args.at }, askedAt);
    if ("problem" in when) return failure(when.problem);

    let target: { threadId: string; channelId: string; place?: Place };
    if (args.thread === undefined || (current !== undefined && args.thread.trim() === current.threadId)) {
      if (current === undefined) return failure(words.NO_THREAD);
      target = current;
    } else {
      const wanted = args.thread.trim();
      if (!isThreadId(wanted)) return failure(words.notAThreadId(wanted));
      const found = await runtime.channelOf(wanted, context.abortSignal ?? new AbortController().signal);
      if ("problem" in found) return failure(found.problem);
      target = { threadId: wanted, channelId: found.channelId, ...(found.place === undefined ? {} : { place: found.place }) };
    }

    const result = await runtime.scheduleOnce(api, target, { askedAt, due: when.due, prompt }, context);
    if ("waiting" in result) {
      return failure(words.tooManyWaiting(result.waiting));
    }
    const { trigger } = result;
    const where = current !== undefined && trigger.threadId === current.threadId ? words.IN_THIS_THREAD : words.inThatThread(trigger.threadId);
    return answer(words.scheduledOnce(trigger.id, where, trigger.due, trigger.due - askedAt));
  }

  // Recurring standing trigger.
  const name = args.name?.trim();
  if (name === undefined || name === "") return failure(words.NO_NAME);
  const notes = args.then === "note";
  const thread = notes ? args.thread : (args.thread?.trim() ?? current?.threadId);

  try {
    const draft = draftTrigger(
      name,
      {
        ...(args.every === undefined ? {} : { every: args.every }),
        ...(args.cron === undefined ? {} : { cron: args.cron }),
        ...(args.timezone === undefined ? {} : { timezone: args.timezone }),
        ...(thread === undefined ? {} : { thread }),
        ...(args.overlap === undefined ? {} : { overlap: args.overlap }),
        ...(args.check === undefined ? {} : { check: args.check }),
        ...(args.when === undefined ? {} : { when: args.when }),
        ...(args.then === undefined ? {} : { then: args.then }),
        ...(args.timeout === undefined ? {} : { timeout: args.timeout }),
        prompt: args.prompt ?? "",
      },
      runtime.triggerCheck,
    );
    const { replaced } = await saveTrigger(runtime.home, draft);
    await runtime.reloadFiles();
    const saved = (await runtime.listStanding()).find((each) => each.name === name);
    const next = saved?.next === undefined || saved.next === null ? "" : words.nextRun(saved.next);
    const where = draft.definition.thread === null ? words.breadcrumb(name) : words.inThread(draft.definition.thread);
    return answer(words.savedTrigger(replaced, name, describeSchedule(draft.definition.schedule), where, next));
  } catch (error) {
    if (error instanceof TriggerFileError) return failure(words.nothingWritten(error.message));
    return failure(words.couldNotSave(name, asError(error).message));
  }
}

async function handleSwitch(rawName: string | undefined, enabled: boolean, runtime: TriggerToolRuntime) {
  const name = rawName?.trim();
  if (name === undefined || name === "") return failure(words.nameToSwitch(enabled));
  try {
    const { changed } = await switchTrigger(runtime.home, name, enabled, runtime.triggerCheck);
    await runtime.reloadFiles();
    return answer(words.switched(changed, enabled, name));
  } catch (error) {
    if (error instanceof NoTriggerError) return failure(error.message);
    if (error instanceof TriggerFileError) return failure(words.notChanged(name, error.message));
    return failure(words.couldNotChange(name, asError(error).message));
  }
}

async function handleRemove(rawName: string | undefined, runtime: TriggerToolRuntime) {
  const name = rawName?.trim();
  if (name === undefined || name === "") return failure(words.NAME_TO_REMOVE);
  // Check if it's a pending one-time trigger ID first.
  const pendingOnce = await runtime.listOnce();
  if (pendingOnce.some((each) => each.id === name)) {
    try {
      await runtime.cancelOnce(name);
      return answer(words.cancelledOnce(name));
    } catch (error) {
      if (isRefusal(error)) return failure(error.message);
      throw error;
    }
  }
  try {
    await removeTrigger(runtime.home, name);
    await runtime.reloadFiles();
    return answer(words.removed(name));
  } catch (error) {
    if (error instanceof NoTriggerError) return failure(error.message);
    return failure(words.couldNotRemove(name, asError(error).message));
  }
}
