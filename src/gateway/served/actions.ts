import type { Host } from "@earendil-works/chord";
import type { Context } from "@earendil-works/chord/context";
import { agentNameProblem } from "../../contracts/agent/index.ts";
import {
  type Address,
  type Answer,
  type DeviceInvitation,
  done,
  fitName,
  type Group,
  type Invitation,
  type Member,
  NAME_RULE,
  needsAdmin,
  type Notification,
  type Principal,
  refused,
  type Revocation,
} from "../../contracts/gateway/index.ts";
import type { Invitations } from "../invitations/index.ts";
import type { Programs } from "../programs/index.ts";
import type { Push } from "../push/index.ts";
import type { Roster } from "../roster/index.ts";

export interface ActionsDeps {
  readonly roster: Roster;
  readonly invitations: Invitations;
  readonly programs: Programs;
  readonly push: Push;
  readonly host: Host<Principal, Revocation>;
  /** The addresses the gateway's entry listens on now, which an invitation sends whoever uses it to. */
  addresses(): Address[];
  /** Where a browser opens the page the gateway serves, which an invitation for a device carries, or undefined when it serves none. */
  page(): string | undefined;
  /** The fingerprint of the gateway's key, which an invitation carries for whoever uses it to check the entry against. */
  readonly fingerprint: string;
  readonly context: Context;
}

/** The refusal of an invitation nobody could use, from a gateway whose entry listens nowhere. */
const NOWHERE = refused(
  "Gateway isn't listening on a network address. Start it with --listen <host:port>.",
);

/** What a caller of `Roster` may do with it, each checked against the roster as it is now, and what the chat server may hand over to tell you. */
export interface Actions {
  invite(caller: Principal, name: string): Answer<Invitation>;
  inviteDevice(caller: Principal): Answer<DeviceInvitation>;
  setAdmin(caller: Principal, member: string, admin: boolean): Answer<Member>;
  rename(caller: Principal, member: string, name: string): Answer<Member>;
  setGroup(caller: Principal, members: readonly string[], group: string | null): Answer<Group>;
  remove(caller: Principal, member: string): Answer<null>;
  takeBack(caller: Principal, way: string): Answer<null>;
  notify(caller: Principal, notification: Notification): Promise<Answer<null>>;
}

export function createActions(deps: ActionsDeps): Actions {
  const { roster, invitations, programs, host } = deps;

  /** The member the caller is, as the roster has it now, so a promotion counts at once. */
  const memberOf = (caller: Principal): Member | undefined =>
    caller.kind === "person" || caller.kind === "agent" ? roster.member(caller.member) : undefined;

  const admins = (): Member[] => roster.members().filter((member) => member.admin);

  const you = (): string => roster.you().name;

  const notAMember = refused("Only network members can do that.");

  const listening = (): Address[] | undefined => {
    const addresses = deps.addresses();
    return addresses.length === 0 ? undefined : addresses;
  };

  return {
    invite(caller, name) {
      const asking = memberOf(caller);
      if (asking === undefined) return notAMember;
      if (!asking.admin) return needsAdmin("Inviting an agent", asking, admins());
      const addresses = listening();
      if (addresses === undefined) return NOWHERE;
      const target = roster.canInvite(name);
      if (target.kind === "refused") return target;
      const { code, expires } = invitations.issue(target.value.name, target.value.member);
      return done({ code, addresses, fingerprint: deps.fingerprint, expires });
    },
    inviteDevice(caller) {
      if (caller.kind !== "person") {
        return refused(`Only ${you()} can invite a device.`);
      }
      const addresses = deps.addresses();
      const page = deps.page() ?? null;
      if (addresses.length === 0 && page === null) return NOWHERE;
      const { code, expires } = invitations.issueForDevice(caller.member);
      return done({ code, addresses, fingerprint: deps.fingerprint, expires, page });
    },
    setAdmin(caller, member, admin) {
      const asking = memberOf(caller);
      if (asking === undefined) return notAMember;
      if (!asking.admin) return needsAdmin(admin ? "Promoting an agent" : "Demoting an agent", asking, admins());
      return roster.setAdmin(member, admin);
    },
    rename(caller, member, name) {
      const asking = memberOf(caller);
      if (asking === undefined) return notAMember;
      if (!asking.admin) return needsAdmin("Renaming an agent", asking, admins());
      const current = roster.member(member);
      if (current?.kind === "person") {
        return refused(`Can't rename ${current.name}: user names are configured in gateway settings, not the roster.`);
      }
      const label = fitName(name);
      if (label === undefined) return refused(`A name ${NAME_RULE}.`);
      const problem = agentNameProblem(label);
      if (problem !== undefined) return refused(problem);
      const renamed = roster.rename(member, label);
      if (renamed.kind === "done" && renamed.value.name !== current?.name) invitations.forgetMember(member);
      return renamed;
    },
    setGroup(caller, members, group) {
      const asking = memberOf(caller);
      if (asking === undefined) return notAMember;
      if (!asking.admin) return needsAdmin("Changing an agent's group", asking, admins());
      return roster.setGroup(members, group);
    },
    remove(caller, member) {
      const asking = memberOf(caller);
      if (asking === undefined) return notAMember;
      if (!asking.admin) return needsAdmin("Removing an agent", asking, admins());
      const removed = roster.remove(member);
      if (removed.kind === "refused") return removed;
      invitations.forgetMember(member);
      host.revoke({ member }, deps.context);
      programs.dropAgent(member);
      return done(null);
    },
    takeBack(caller, id) {
      const way = roster.ways().find((each) => each.id === id);
      if (way === undefined) return refused(`Device ${id} not found.`);
      if (caller.kind !== "person") {
        const asking = memberOf(caller);
        if (asking === undefined) return notAMember;
        if (way.kind === "device") {
          return refused(`Only ${you()} can revoke a device token.`);
        }
        if (!asking.admin) return needsAdmin("Revoking an agent's token", asking, admins());
      }
      roster.takeBack(id);
      host.revoke({ way: id }, deps.context);
      // Chord leaves a route link open, so the agent's own link is closed here.
      if (way.kind === "token") programs.dropAgent(way.member);
      return done(null);
    },
    async notify(caller, notification) {
      if (caller.kind !== "chat") return refused("Only the chat server hands the gateway something to tell you.");
      await deps.push.notify(notification);
      return done(null);
    },
  };
}
