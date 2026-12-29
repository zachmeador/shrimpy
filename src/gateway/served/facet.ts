import { defineFacet, type Facet } from "@earendil-works/chord";
import {
  type Answer,
  done,
  type Member,
  Notifications,
  type Principal,
  refused,
  Roster,
  type SharedSkill,
  SharedSkills,
  type SkillPiece,
  type WayIn,
  WorkspaceContext,
  type WorkspaceFile,
} from "../../contracts/gateway/index.ts";
import { why } from "../../lib/files/index.ts";
import { type HostedSkill, type SharedSkillsHost, skillsFor } from "../skills/index.ts";
import type { Actions } from "./actions.ts";
import type { GatewayView, View } from "./view.ts";

/** The member `caller` is, in `view`, or null for a program that isn't one. */
function youIn(view: GatewayView, caller: Principal): Member | null {
  if (caller.kind !== "person" && caller.kind !== "agent") return null;
  const entry = view.members.find((member) => member.id === caller.member);
  return entry === undefined ? null : { id: entry.id, kind: entry.kind, name: entry.name, admin: entry.admin };
}

/** The ways in `caller` sees: all of them for you, the agents' for an admin, and none for anyone else. */
function waysFor(view: GatewayView, caller: Principal): WayIn[] {
  if (caller.kind === "person") return view.ways;
  if (caller.kind !== "agent") return [];
  const admin = view.members.find((member) => member.id === caller.member)?.admin === true;
  return admin ? view.ways.filter((way) => way.kind === "token") : [];
}

/** Return shared skills assigned to `caller` (matching agent name for agents, empty for other callers). */
function skillsOf(skills: readonly HostedSkill[], view: GatewayView, caller: Principal): SharedSkill[] {
  if (caller.kind !== "agent") return [];
  const entry = view.members.find((member) => member.id === caller.member);
  return entry === undefined ? [] : skillsFor(skills, entry.name);
}

/** Read a requested byte range from a file in the caller's assigned shared skills. */
async function pieceOf(given: readonly SharedSkill[], piece: SkillPiece, read: SharedSkillsHost["read"] | undefined): Promise<Answer<Uint8Array>> {
  const { folder, path, offset, length } = piece;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1) {
    return refused("Invalid offset or length: offset must be >= 0 and length >= 1.");
  }
  const skill = given.find((each) => each.folder === folder);
  if (read === undefined || skill?.files.some((file) => file.path === path) !== true) return refused(`Shared skill file not found: ${folder}/${path}.`);
  try {
    return done(await read(skill, piece));
  } catch (error) {
    return refused(`Failed to read ${folder}/${path}: ${why(error)}.`);
  }
}

/** Backing views and handlers for the Chord objects served by the gateway. */
export interface Sources {
  /** Current roster and connected program state. */
  readonly view: View<GatewayView>;
  /** Current workspace context files. */
  readonly workspace: View<WorkspaceFile[]>;
  /** Hosted shared skills with their agent targeting rules. */
  readonly skills: View<HostedSkill[]>;
  /** Chunk reader for hosted shared skill files, if shared skills are enabled. */
  readonly readSkill: SharedSkillsHost["read"] | undefined;
  readonly actions: Actions;
}

/**
 * Build the gateway's Chord facet serving `Roster` (per-caller view),
 * `Notifications` (push delivery from chat), `WorkspaceContext` (shared across
 * all callers), and `SharedSkills` (per-caller filtered skills and file chunk
 * reads scoped to the caller's assigned skills).
 */
export function gatewayFacet({ view, workspace, skills, readSkill, actions }: Sources): Facet<Principal> {
  return defineFacet<Principal>((host) => {
    host.serve(WorkspaceContext, (_params, _caller, self) => ({ files: self.follow(workspace.follow) }));
    host.serve(SharedSkills, (_params, caller, self) => {
      const followed = [self.follow(skills.follow), self.follow(view.follow)] as const;
      const given = self.derive(followed, ([hosted, current]) => skillsOf(hosted, current, caller));
      return { skills: given, read: async (piece) => pieceOf(given.value, piece, readSkill) };
    });
    host.serve(Notifications, (_params, caller) => ({ notify: async (notification) => actions.notify(caller, notification) }));
    host.serve(
      Roster,
      (_params, caller, self) => {
        const followed = self.follow(view.follow);
        return {
          id: self.derive([followed], ([current]) => current.id),
          you: self.derive([followed], ([current]) => youIn(current, caller)),
          members: self.derive([followed], ([current]) => current.members),
          programs: self.derive([followed], ([current]) => current.programs),
          turnedAway: self.derive([followed], ([current]) => current.turnedAway),
          ways: self.derive([followed], ([current]) => waysFor(current, caller)),
          invite: async ({ name }) => actions.invite(caller, name),
          inviteDevice: async () => actions.inviteDevice(caller),
          promote: async ({ member }) => actions.setAdmin(caller, member, true),
          demote: async ({ member }) => actions.setAdmin(caller, member, false),
          rename: async ({ member, name }) => actions.rename(caller, member, name),
          remove: async ({ member }) => actions.remove(caller, member),
          takeBack: async ({ way }) => actions.takeBack(caller, way),
        };
      },
      // 3.1.0 shipped Roster v4 without `rename`; older callers never invoke it, so no adapter mapping is needed.
      { accepts: { 4: {} } },
    );
  });
}
