import type { AgentModel } from "../../../contracts/agent/index.ts";
import { createListeners } from "../../../lib/listeners/index.ts";
import { type ClientState, draftKey, type Farewell, type Model } from "../index.ts";

/** A state that does nothing but remember what it was asked, for tests of what draws it and what its keys do. */
export interface FakeState extends ClientState {
  /** What was done to it, in order, such as "select scout", "write hello" or "note no-command". */
  readonly calls: string[];
  /** What it answers. */
  readonly answers: { write: boolean; send: boolean; farewell: Farewell | undefined; models: AgentModel[] | undefined };
  /** Change the model the way the real state would after something happened, and tell whoever listens. */
  show(model: Model): void;
}

export function fakeState(initial: Model): FakeState {
  let model = initial;
  const listeners = createListeners<Model>(() => undefined);
  const calls: string[] = [];
  const answers: FakeState["answers"] = { write: true, send: true, farewell: undefined, models: undefined };
  return {
    calls,
    answers,
    show(next) {
      model = next;
      listeners.notify(model);
    },
    model: () => model,
    subscribe: (listener) => listeners.add(listener),
    selectAgent: (name) => void calls.push(`select ${name}`),
    selectRoom: (id) => void calls.push(`room ${id}`),
    selectReadOnly: (id) => void calls.push(`read-only ${id}`),
    openThread: (threadId) => void calls.push(`open ${threadId}`),
    openFrom: (agentId, threadId) => void calls.push(`open from ${agentId} ${threadId}`),
    closeItem: () => void calls.push("close"),
    startThread: (place) => void calls.push(place === undefined ? "start" : `start in ${place.kind} ${place.id}`),
    turnOver: () => void calls.push("turn over"),
    showView: (agent) => void calls.push(`show view ${agent}`),
    look: () => undefined,
    joinRoom() {
      calls.push("join");
      return Promise.resolve();
    },
    write(text, files = []) {
      calls.push(`write ${text}${files.map((file) => ` [${file.name}]`).join("")}`);
      return Promise.resolve(answers.write);
    },
    send(text, files = []) {
      calls.push(`send ${text}${files.map((file) => ` [${file.name}]`).join("")}`);
      return Promise.resolve(answers.send);
    },
    drafts: () => new Map(),
    draftKeyOf: (item) => draftKey(item),
    fetchFile(attachment) {
      calls.push(`fetch ${attachment.name}`);
      return Promise.resolve({ problem: { said: "A fake fetches nothing." } });
    },
    sessionImage(agent, entry, index) {
      calls.push(`session image ${agent} ${String(entry)} ${String(index)}`);
      return Promise.resolve({ problem: { said: "A fake fetches nothing." } });
    },
    rename(typed) {
      calls.push(`rename ${typed}`);
      return Promise.resolve();
    },
    archive(archived) {
      calls.push(archived ? "archive" : "unarchive");
      return Promise.resolve();
    },
    pin(pinned) {
      calls.push(pinned ? "pin" : "unpin");
      return Promise.resolve();
    },
    mute(muted) {
      calls.push(muted ? "mute" : "unmute");
      return Promise.resolve();
    },
    search: (query) => void calls.push(`search ${query}`),
    closeSearch: () => void calls.push("close search"),
    openHit: (hit) => void calls.push(`open hit ${hit.message.id}`),
    note: (notice) => void calls.push(`note ${notice.kind}`),
    models: () => Promise.resolve(answers.models),
    readFolder: (path) => void calls.push(`folder ${path}`),
    readContext: () => void calls.push("context"),
    readIndex: () => void calls.push("index"),
    findInHome: (query) => void calls.push(`find ${query}`),
    readThumbnail: (path) => void calls.push(`thumbnail ${path}`),
    readLinksTo: (path) => void calls.push(`links ${path}`),
    readFile: (path) => void calls.push(`file ${path}`),
    readPage: () => void calls.push("page"),
    followProcessOutput(agentId, procId) {
      calls.push(`process output ${agentId} ${procId}`);
      return () => void calls.push(`stop process output ${agentId} ${procId}`);
    },
    killProcess(agentId, procId) {
      calls.push(`kill ${agentId} ${procId}`);
      return Promise.resolve();
    },
    cancelWatch(agentId, watchId) {
      calls.push(`cancel watch ${agentId} ${watchId}`);
      return Promise.resolve();
    },
    cancelTrigger(agentId, triggerId) {
      calls.push(`cancel trigger ${agentId} ${triggerId}`);
      return Promise.resolve();
    },
    fireTrigger(agentId, name) {
      calls.push(`fire ${agentId} ${name}`);
      return Promise.resolve();
    },
    switchTrigger(agentId, name, on) {
      calls.push(`switch ${agentId} ${name} ${on ? "on" : "off"}`);
      return Promise.resolve();
    },
    stopSession(agentId) {
      calls.push(`stop session ${agentId}`);
      return Promise.resolve();
    },
    farewell: () => answers.farewell,
    close() {
      listeners.clear();
      return Promise.resolve();
    },
  };
}
