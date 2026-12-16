import { arr, bool, int, method, nul, obj, opt, remote, str, union } from "@earendil-works/chord";
import { agent, answerOf, RefusedSchema } from "../gateway/index.ts";
import {
  AgentModelSchema,
  DefaultModelSchema,
  HomeEntrySchema,
  ModelIdSchema,
  HomeFileSchema,
  HomeFoundSchema,
  HomeIndexSchema,
  HomePictureSchema,
  OccurrenceSchema,
  OnceTriggerSchema,
  PigmentSchema,
  ProcessOutputSchema,
  ProcessSummarySchema,
  ReloadedSchema,
  SessionSummarySchema,
  TriggerDetailSchema,
  TriggerSummarySchema,
  WatchSummarySchema,
} from "./shapes.ts";

/** The most bytes a file of the home has for the agent to show it as text: 1 MB. */
export const MAX_TEXT_BYTES = 1_000_000;

/** The most bytes a file of the home has for the agent to show it as an image, as it is: 10 MB. */
export const MAX_IMAGE_BYTES = 10_000_000;

/** The most bytes a file of the home has for the agent to open it at all: 100 MB, and an image over `MAX_IMAGE_BYTES` up to it shows as a smaller copy of itself. */
export const MAX_PREVIEW_BYTES = 100_000_000;

/**
 * One agent as the caller sees it, at `agent({ id: agent })`: its sessions,
 * its standing and one-shot triggers, its running background processes, its
 * open watches on other agents, its default model and how it looks, kept live,
 * what a client does with the agent as a whole, and its home's files, to look
 * at. Through this contract the agent changes its own files only as `setModel`
 * and `switchTrigger` ask: the model its `agent.json` names, and whether a
 * trigger is on. Everything else in the home, such as making or removing a
 * trigger or what wakes it in a room, it changes with its own tools and shell.
 *
 * `refusal` is null, or why the caller may not watch this agent, and then its
 * sessions, triggers, processes and watches are empty, its model is null and
 * every method answers with that refusal.
 * Its sigil and pigment show to every caller. You, the agent itself, an admin
 * and a client on the agent's home socket may watch it. It follows the live
 * roster, so a promotion shows at once.
 */
export const Agent = remote("shrimpy.agent", {
  version: 5,
  params: { agent: str() },
  hostAddress: ({ agent: id }) => agent({ id }),
  state: {
    /** Null, or why the caller may not watch this agent. */
    refusal: union([RefusedSchema, nul()]),
    /** Its sessions, in the order they were made, each with where it is and whether a turn is underway in it. */
    sessions: arr(SessionSummarySchema),
    /**
     * Its standing triggers, in order of name, each with when it is next
     * due and how its last occurrence ended. The agent reads its triggers
     * from the files of its home when it starts and whenever they change,
     * and this is what it runs now.
     */
    triggers: arr(TriggerSummarySchema),
    /** Pending one-shot triggers across all threads, soonest first. */
    onceTriggers: arr(OnceTriggerSchema),
    /** Running background `bash` processes across all threads, oldest first. */
    processes: arr(ProcessSummarySchema),
    /** Live watches on other agents across all threads, oldest first. */
    watches: arr(WatchSummarySchema),
    /**
     * Its sigil: the twelve lines of `sigil` in its home's `agent.json`, `#`
     * for on and `.` for off, or null when it has none or it isn't twelve by
     * twelve. The agent reads it again whenever it changes.
     */
    sigil: union([arr(str()), nul()]),
    /** The color its sigil is drawn in, as its `agent.json` names it, or null when it names none. */
    pigment: union([PigmentSchema, nul()]),
    /**
     * The model its sessions follow by default, which a session follows
     * until it is given another, as the agent last read it from its home.
     */
    model: union([DefaultModelSchema, nul()]),
  },
  methods: {
    /**
     * The models the agent can use now, in order of provider and then ID,
     * each with the name Pi has for it. A model can be used when Pi's model
     * runtime can reach it with the keys and sign-ins the agent has and the
     * servers its files declare. The default model is missing from the list
     * when the agent can't use it now.
     */
    models: method(undefined, answerOf(arr(AgentModelSchema))),
    /** One standing trigger with its definition and its most recent occurrences, newest first. */
    trigger: method(obj({ name: str() }), answerOf(TriggerDetailSchema)),
    /**
     * Fires a standing trigger once now, apart from its schedule, which it
     * keeps, answering with the occurrence it made, which has not ended yet
     * unless it was skipped. A trigger that is off can still be fired. A
     * trigger with a check runs it now, and whatever it prints counts as
     * news.
     */
    fire: method(obj({ name: str() }), answerOf(OccurrenceSchema)),
    /**
     * Reads the home's instructions, context files, skills, triggers, wake
     * file and model again, now, after a reading that is under way. The agent
     * does this by itself within a few seconds of a change, so this is for
     * whoever has just changed a file and wants the answer at once. A file
     * that can't be used is left out and named in the answer.
     */
    reload: method(undefined, answerOf(ReloadedSchema)),
    /**
     * Names `model` in the home's `agent.json`, or takes the model out of it
     * for null, so that the agent follows the folder's default model, then
     * reads the home again and answers as `reload` does. A model the agent
     * can't use now is refused, and so is null when the folder has no
     * default model or the agent can't use it, and then the file is left
     * as it was.
     */
    setModel: method(obj({ model: union([ModelIdSchema, nul()]) }), answerOf(ReloadedSchema)),
    /**
     * Turns the standing trigger `name` on or off in its file,
     * `triggers/<name>.md` in the home, then reads the home again, and
     * answers with the trigger as the agent runs it now. A trigger that is
     * on comes due on its schedule, counted from now; one that is off never
     * does, though `fire` still runs it, and an occurrence that is running
     * goes on. A trigger that is already as asked is left alone. A name the
     * home has no trigger of is refused, and so is a file that doesn't
     * check out, which is left as it was.
     */
    switchTrigger: method(obj({ name: str(), on: bool() }), answerOf(TriggerSummarySchema)),
    /** Recent combined stdout/stderr tail for a background `bash` process. */
    processOutput: method(obj({ id: str(), lines: opt(int({ min: 1, max: 2000 })) }), answerOf(ProcessOutputSchema)),
    /** Kill a running background `bash` process group, post a `killed` wake line, and wake its owning session. */
    killProcess: method(obj({ id: str() }), answerOf(nul())),
    /** Cancel a pending one-shot trigger silently (leaves no wake line and does not wake the session). */
    cancelTrigger: method(obj({ id: str() }), answerOf(nul())),
    /** Dismiss an open watch on another agent silently (leaves no wake line and does not wake the session). */
    cancelWatch: method(obj({ id: str() }), answerOf(nul())),
    /**
     * The entries of a folder of the home, in order of name. `path` is where
     * the folder is in the home, with `/` between folders, and `""` is the
     * home itself. `state/` is never listed, and a path that
     * leads out of the home, by `..`, from `/` or through a link, is refused.
     */
    folder: method(obj({ path: str() }), answerOf(arr(HomeEntrySchema))),
    /**
     * One file of the home, at a path as `folder` takes one: as text, up to
     * `MAX_TEXT_BYTES`, or as a PNG, JPEG, GIF, WebP or AVIF image, as it is
     * up to `MAX_IMAGE_BYTES`, and a larger one, up to `MAX_PREVIEW_BYTES`,
     * as a smaller copy of itself, a PNG or a JPEG, the way a model is shown
     * it. Anything else is refused with why, and so is anything in `state/`
     * and any path `folder` refuses.
     */
    file: method(obj({ path: str() }), answerOf(HomeFileSchema)),
    /**
     * Every file of the home, in order of path, each at a path as `file` takes
     * one. A link to a file in the home is listed where the link is, and a
     * link to a folder is not followed, so a folder's files are listed only
     * where the folder is. Nothing in `state/` or out of the home is listed,
     * and neither is what is in a folder named `.git` or `node_modules`. It
     * lists at most 20,000 files, and `cut` says the home has more.
     */
    files: method(undefined, answerOf(HomeIndexSchema)),
    /**
     * The lines of the home's text files that hold every word of `query`,
     * whatever their case, with words in double quotes kept together, as
     * chat's search reads a query. The text files are those `files` lists
     * that `file` shows as text. Each line comes with its file's path, its
     * number counting from 1, and its words with single spaces, cut to 400
     * characters around the first word found. The files that changed last come first, and each file's
     * lines in order. It answers with at most `limit` lines, 200 unless it
     * says, and `cut` says more were found. A query with no words finds
     * nothing.
     */
    find: method(obj({ query: str(), limit: opt(int({ min: 1, max: 500 })) }), answerOf(HomeFoundSchema)),
    /**
     * A picture of the home made small, to fit within 320 by 320 pixels, as a
     * PNG or a JPEG, which `mediaType` says. `path` is as `file` takes one.
     * Anything that isn't a PNG, JPEG, GIF or WebP picture is refused with
     * why, AVIF included, and so is any path `file` refuses. The agent makes
     * one thumbnail at a time.
     */
    thumbnail: method(obj({ path: str() }), answerOf(HomePictureSchema)),
  },
});
