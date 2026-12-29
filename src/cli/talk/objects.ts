import type { Contract, Host, ParamsOf, Reference, RefState } from "@earendil-works/chord";
import type { Agent, Session } from "../../contracts/agent/index.ts";
import { Channel, type Thread } from "../../contracts/chat/index.ts";
import {
  type Client,
  contextOf,
  holding,
  isOtherVersion,
  type Principal,
  type Revocation,
  Roster,
  unlessRefused,
  waitingOnVersion,
} from "../../contracts/gateway/index.ts";

/** A host that holds the other programs' objects: a command's link to the gateway, or to an agent's home. */
export type Holder = { readonly host: Host<Principal, Revocation> };

/** A thread a command holds. */
export type HeldThread = Reference<typeof Thread>;
/** An agent a command holds. */
export type HeldAgent = Reference<typeof Agent>;
/** A session a command holds. */
export type HeldSession = Reference<typeof Session>;

/** The channel `id`, as `holder` has it, for as long as `work` runs. It is refused as chat refuses it. */
export function onChannel<T>(holder: Holder, id: string, work: (channel: Reference<typeof Channel>) => Promise<T> | T, signal?: AbortSignal): Promise<T> {
  return holding(holder.host.get(Channel, { channel: id }, contextOf(signal)), (channel) => {
    unlessRefused(channel.refusal.value);
    return work(channel);
  });
}

/** The roster as `client` sees it, for as long as `work` runs. */
export function onRoster<T>({ host, versions }: Client, work: (roster: Reference<typeof Roster>) => Promise<T> | T, signal?: AbortSignal): Promise<T> {
  return holding(fitting({ host, named: { what: "the gateway", version: versions.shrimpy } }, Roster, {}, signal), work);
}

/**
 * The object of `Type` at `params` once it is live, as `get` gives it, or, as
 * soon as the program that has it turns out to serve another version of it, an
 * error that names the program and the Shrimpy it runs, where `get` would wait
 * for one of them to be updated.
 */
export async function fitting<C extends Contract>(
  { host, named }: Holder & { readonly named: { what: string; version: string | undefined } },
  Type: C,
  params: ParamsOf<C>,
  signal?: AbortSignal,
): Promise<Reference<C>> {
  const other = new AbortController();
  const watching = host.hold(Type, params, contextOf(signal));
  const look = (state: RefState): void => {
    if (state.kind === "failed" && isOtherVersion(state.cause.error)) other.abort();
  };
  void watching.state.watch(contextOf(signal)).then(
    (watch) => {
      look(watch.value);
      watch.start(async (call) => {
        if (call.kind === "value") look(call.value);
      });
    },
    () => undefined,
  );
  try {
    return await host.get(Type, params, contextOf(signal === undefined ? other.signal : AbortSignal.any([signal, other.signal])));
  } catch (error) {
    if (!other.signal.aborted) throw error;
    throw new Error(waitingOnVersion(named.what, named.version, "this command"), { cause: error });
  } finally {
    watching.release();
  }
}
