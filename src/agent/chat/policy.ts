import { DEFAULT_WAKE_POLICY, type WakePolicy, type WakeSettings } from "../../contracts/agent/index.ts";
import { nameKey } from "../../contracts/gateway/index.ts";

/**
 * What wakes the agent in each room, as it chose in a file of its home, which it
 * reads at its start and again whenever it changes.
 */
export interface Wakes {
  /** The policy of the room with this name, whatever the case. */
  of(room: string): WakePolicy;
  /** Hold these settings from now on. */
  replace(settings: WakeSettings): void;
}

/** Room wake policy lookup, falling back to `unset` for rooms without an explicit policy. */
export function createWakes(settings: WakeSettings = {}, unset: WakePolicy = DEFAULT_WAKE_POLICY): Wakes {
  let held = lowered(settings);
  return {
    of: (room) => held.get(nameKey(room)) ?? unset,
    replace(next) {
      held = lowered(next);
    },
  };
}

const lowered = (settings: WakeSettings): ReadonlyMap<string, WakePolicy> =>
  new Map(Object.entries(settings).map(([room, policy]) => [nameKey(room), policy]));
