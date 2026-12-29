import type { AgentModel } from "../../contracts/agent/index.ts";
import { type Answer, nameKey, valueOf } from "../../contracts/gateway/index.ts";
import { type AgentCalls, Down, problemOf } from "../network/index.ts";
import type { Holdings } from "./holdings.ts";
import type { Fetched } from "./model.ts";
import { devicesOf, statusOf } from "./status.ts";
import type { Store } from "./store.ts";

/** How long the models an agent said it can use are kept before it is asked again. A list is narrowed by typing, and each key asks for the list. */
const MODELS_KEPT_MS = 10_000;
/** How long an agent is waited for to say its models. The editor asks for one list at a time, so one that never came would hold up every key after it. */
const MODELS_WAIT_MS = 3000;
/** How long taking back a device waits for the gateway. */
const TAKE_BACK_MS = 10_000;

/** What the person asks in a thread that the client answers itself: `/status`, `/devices` and taking a device back, and the models of the thread's agent. */
export interface Asking {
  readStatus(): void;
  readDevices(): void;
  takeBack(written: string): Promise<void>;
  models(): Promise<AgentModel[] | undefined>;
  showModel(): void;
  showEffort(): void;
}

type AskAgent = <T>(agentId: string, ask: (calls: AgentCalls, signal: AbortSignal) => Promise<Answer<T>>, ms?: number) => Promise<Fetched<T>>;

export function createAsking(store: Store, held: Holdings, clock: () => number, askAgent: AskAgent): Asking {
  // The models an agent said it can use, and when. A clock that only goes forward keeps them, so a changed system time cannot.
  let kept: { agent: string; at: number; models: AgentModel[] } | undefined;

  /**
   * The models the agent with member ID `agent` can use: what it said in the
   * last few seconds, or else what it says when asked. Undefined when it says
   * nothing in time, or refuses; that is not kept, so the next key asks again.
   */
  async function modelsOf(agent: string): Promise<AgentModel[] | undefined> {
    if (kept?.agent === agent && performance.now() - kept.at < MODELS_KEPT_MS) return kept.models;
    const read = await askAgent(agent, (calls, signal) => calls.models(signal), MODELS_WAIT_MS);
    if ("problem" in read) return undefined;
    kept = { agent, at: performance.now(), models: read.value };
    return read.value;
  }

  return {
    readStatus() {
      const model = store.model();
      if (model.open.item === undefined) return;
      store.set({ status: statusOf(model, clock()) });
    },

    readDevices() {
      const model = store.model();
      if (model.open.item === undefined) return;
      store.set({ status: { at: clock(), about: { kind: "devices", devices: devicesOf(model) } } });
    },

    async takeBack(written) {
      const devices = devicesOf(store.model());
      // An ID or a label, whatever the case, as names are compared.
      const wanted = nameKey(written.trim());
      const byId = devices.filter((device) => nameKey(device.id) === wanted);
      const named = byId.length > 0 ? byId : devices.filter((device) => device.label !== null && nameKey(device.label) === wanted);
      if (named.length === 0) {
        store.say({ kind: "no-device", written: written.trim(), devices: devices.map((device) => device.label ?? device.id) });
        return;
      }
      const [device] = named;
      if (named.length > 1 || device === undefined) {
        store.say({ kind: "devices-alike", written: written.trim() });
        return;
      }
      try {
        const { gateway } = store.model();
        if (gateway.state === "down") throw new Down(gateway.why);
        valueOf(await held.roster.calls.takeBack(device.id, AbortSignal.timeout(TAKE_BACK_MS)));
      } catch (error) {
        store.say({ kind: "not-taken-back", problem: problemOf(error) });
        return;
      }
      const model = store.model();
      if (model.status?.about.kind === "devices") {
        const left = devicesOf(model).filter((each) => each.id !== device.id);
        store.set({ status: { at: clock(), about: { kind: "devices", devices: left } } });
      }
      store.say({ kind: "taken-back", device: device.label ?? device.id });
    },

    async models() {
      const model = store.model();
      const { item } = model.open;
      const agent = item?.place.kind === "agent" ? model.agents[item.place.id] : undefined;
      if (item === undefined || agent?.link.state !== "up" || agent.harness !== null) return undefined;
      return modelsOf(item.place.id);
    },

    showModel() {
      const model = store.model();
      const { item } = model.open;
      // A room's thread has no one agent whose model this could be, even when it was opened from an agent's list.
      const agent = item?.place.kind === "agent" ? model.agents[item.place.id] : undefined;
      if (item === undefined || agent === undefined) return;
      if (agent.link.state === "down") return store.say({ kind: "not-shown", what: "model", problem: { down: agent.link.why } });
      if (agent.harness !== null) return store.say({ kind: "model-fixed", model: agent.defaultModel ?? null });
      const view = item.thread === undefined ? undefined : model.behind[item.place.id];
      if (view === undefined) return store.say({ kind: "model-unstarted", defaultModel: agent.defaultModel });
      const { model: used, ownModel } = view.status;
      // The default is worth saying when the thread's model is not it.
      store.say({ kind: "model-is", model: used, own: ownModel, defaultModel: ownModel ? agent.defaultModel : undefined });
    },

    showEffort() {
      const model = store.model();
      const { item } = model.open;
      const agent = item?.place.kind === "agent" ? model.agents[item.place.id] : undefined;
      if (item === undefined || agent === undefined) return;
      if (agent.link.state === "down") return store.say({ kind: "not-shown", what: "effort", problem: { down: agent.link.why } });
      const own = item.thread === undefined ? null : (model.behind[item.place.id]?.effort ?? null);
      store.say({ kind: "effort-is", own, agent: agent.effort, harness: agent.harness !== null });
    },
  };
}
