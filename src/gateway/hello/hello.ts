import type { Host } from "@earendil-works/chord";
import type { Context } from "@earendil-works/chord/context";
import {
  type Answer,
  type Hello,
  type HelloAnswer,
  type Machine,
  type Member,
  nameKey,
  type Principal,
  type Reason,
  type Refused,
  refused,
  type Revocation,
  takeHello,
  turnAway,
  welcome as welcomed,
  type Welcome,
  type Who,
} from "../../contracts/gateway/index.ts";
import { newToken } from "../../contracts/gateway/node.ts";
import type { Greeted, NodeLinked } from "../../lib/link/node.ts";
import { localTime } from "../../lib/time/index.ts";
import type { Invitations } from "../invitations/index.ts";
import type { Programs } from "../programs/index.ts";
import type { Roster } from "../roster/index.ts";

/** The door a connection came in by: the gateway's own socket, or its entry on an address. The page's door has a greeting of its own. */
export type Door = "socket" | "entry";

/** What the gateway answers, and decides, for each door. */
export interface Greeter {
  /** What the gateway answers a hello that came in by `door`. */
  readonly greet: (door: Door) => (raw: unknown, headers: unknown, again: boolean) => Greeted;
  /**
   * What the gateway answers a hello at the page's door, which only the web
   * client says: `kept` is the token the browser keeps in its cookie for the
   * door, if it sent one, and is who the browser is.
   */
  readonly greetPage: (raw: unknown, kept: string | undefined) => Greeted;
  /**
   * Let a browser in as a device of yours with an invitation's `code`,
   * labelled `label`: the answer, as a hello's, and the token the gateway made
   * for the browser when it is let in.
   */
  readonly letBrowserIn: (code: string, label: string) => { answer: HelloAnswer; token?: string };
}

export interface HelloDeps {
  readonly roster: Roster;
  readonly programs: Programs;
  readonly invitations: Invitations;
  readonly host: Host<Principal, Revocation>;
  /** Where the gateway runs, which every welcome says. */
  readonly machine: Machine;
  /** The parent of the work arriving on clients' links. */
  readonly context: Context;
}

const ANSWERING = { who: "The gateway", where: "on the gateway's machine", self: "this gateway" };

const ANSWERS_WITHIN_MS = 2_000;

const CODE_USED = "Invitation already used. Run shrimpy invite for a new one.";

const TOO_MANY_WRONG = "Too many invalid invite codes. Try again in a minute.";

const notInvited = (why: "unknown" | "used" | "limited", unknown: string): string =>
  why === "used" ? CODE_USED : why === "limited" ? TOO_MANY_WRONG : unknown;

const noInvitationFor = (name: string): string => `Invalid or expired invite code for ${name}. Run shrimpy invite ${name} for a new one.`;

const NOT_A_PROGRAM = "That is a device token; only agents can connect as programs.";

const NO_DEVICE_INVITATION = "Invalid or expired invite code. Run shrimpy invite for a new one.";

const NO_MACHINE = "Handshake is missing machine info.";

const ONLY_THE_PAGE = "This endpoint only accepts web client connections.";

const BROWSER_NOT_IN = "Not signed in. Run shrimpy invite and open the link here.";

const BROWSER_UNKNOWN = "Session revoked or expired. Run shrimpy invite and open the new link here.";

/**
 * Who a connection is, from its hello and the door it came in by, and what the
 * gateway answers. A client's link is accepted, stamped with who it is; a
 * program's is taken as the route to it; a join gets its answer and its
 * connection closes. Everything is decided at once, so two hellos are never
 * decided at the same time. A browser is let in by the code its page shows the
 * page's door, and is known by its cookie from then on.
 */
export function greeter(deps: HelloDeps): Greeter {
  const { roster, programs, invitations, host, context } = deps;
  const welcome = (you: Member | null): Welcome => welcomed(you, roster.id, deps.machine);

  const away = (words: string, reason: Reason | null = null): Greeted => ({ answer: turnAway(words, reason) });

  /** A refusal from the roster, passed on as the answer with its reason. */
  const passOn = (refusal: Refused): Greeted => ({ answer: { ...turnAway(refusal.words), reason: refusal.reason } });

  const unknownToken = away(
    "Unknown token. It may have been revoked, or the roster was replaced.",
    "unknown_token",
  );

  /** The removed agent whose token `token` was, turned away as removed, or undefined when it wasn't one. */
  const removedAway = (token: string): Greeted | undefined => {
    const gone = roster.removedWith(token);
    if (gone === undefined) return undefined;
    return away(
      `Agent "${gone.name}" was removed at ${localTime(gone.removedAt)}. Re-invite it to add it back as a new member.`,
      "removed",
    );
  };

  const running = (member: Member): Greeted =>
    away(
      `Agent "${member.name}" is already connected with this token.`,
      "agent_running",
    );

  const client = (token: string | null, door: Door): Greeted => {
    let you: Member;
    let principal: Principal;
    if (token === null) {
      if (door !== "socket") return away("Over the gateway's entry a client shows a token: a device's, or an agent's.");
      you = roster.you();
      principal = { kind: "person", member: you.id, way: { kind: "socket" } };
    } else {
      const found = roster.recognize(token);
      if (found === undefined) return removedAway(token) ?? unknownToken;
      you = found.member;
      principal = { kind: you.kind, member: you.id, way: found.way };
    }
    return { answer: welcome(you), take: (linked) => host.accept(linked.link, { principal }, context) };
  };

  const agentProgram = (who: Extract<Who, { kind: "agent" }>, shrimpy: string, machine: Machine, door: Door, again: boolean): Greeted => {
    const found = roster.recognize(who.token);
    if (found?.way.kind === "device") return away(NOT_A_PROGRAM);
    const gone = found === undefined ? removedAway(who.token) : undefined;
    if (gone !== undefined) return gone;
    // A token this roster doesn't know is refused over the entry, and also on the gateway's socket when the home already
    // belonged to this roster (its token was taken back or replaced).
    if (found === undefined && (door !== "socket" || who.roster === roster.id)) return unknownToken;
    if (found !== undefined && programs.agentLinked(found.member.id)) {
      if (again) return running(found.member);
      return { askAgain: programs.dropAgentUnlessItAnswers(found.member.id, ANSWERS_WITHIN_MS) };
    }
    let member: Member;
    if (found !== undefined) {
      member = found.member;
    } else {
      // On the gateway's own socket, a home with a fresh token (such as after deleting state/member.json) reclaims an
      // existing agent of that name whose token was taken back, keeping its ID and DMs without needing an invitation.
      const ways = roster.ways();
      const tokenless = roster
        .members()
        .find((each) => each.kind === "agent" && nameKey(each.name) === nameKey(who.name) && !ways.some((way) => way.member === each.id));
      const made = tokenless === undefined ? roster.join(who.name, who.token) : roster.replaceToken(tokenless.id, who.token);
      if (made.kind === "refused") return passOn(made);
      member = "member" in made.value ? made.value.member : made.value;
    }
    const way = roster.recognize(who.token)?.way;
    if (way?.kind !== "token") return unknownToken;
    const principal = { kind: "agent", member: member.id, way } as const;
    const take = (linked: NodeLinked): void => {
      roster.linked(member.id, { machine, home: who.home }, Date.now());
      programs.takeAgent(principal, member.name, shrimpy, machine, linked);
    };
    return { answer: welcome(member), take };
  };

  const chatProgram = (shrimpy: string, machine: Machine, door: Door): Greeted => {
    if (door !== "socket") return away("The chat server links in on the gateway's own socket, on the gateway's machine.");
    if (programs.chatLinked()) return away("A chat server is linked already, and a gateway has one.");
    return { answer: welcome(null), take: (linked) => programs.takeChat(shrimpy, machine, linked) };
  };

  /** Let a device of yours in with an invitation's `code`, as the holder of `token`, labelled `label`. */
  const letDeviceIn = (code: string, token: string, label: string): Answer<Member> => {
    const invited = invitations.checkForDevice(code);
    if (!invited.ok) return refused(notInvited(invited.why, NO_DEVICE_INVITATION));
    const added = roster.addDevice(invited.person, token, label);
    if (added.kind === "done") invited.spend();
    return added;
  };

  const join = (who: Extract<Who, { kind: "join" }>, machine: Machine | null, door: Door): Greeted => {
    if (door !== "entry") {
      return away("Joining is for the gateway's entry. On its own socket an agent links in with its new token, and you are you already.");
    }
    const known = roster.recognize(who.token);
    if (who.name === null) {
      // A device that never heard its answer shows the same token again, and is let in: its code was used for it.
      if (known?.way.kind === "device") return { answer: welcome(known.member) };
      if (known !== undefined) return away("That token is an agent's, and a token belongs to one member.");
      if (machine === null) return away(NO_MACHINE);
      const joined = letDeviceIn(who.code, who.token, machine.host);
      return joined.kind === "refused" ? passOn(joined) : { answer: welcome(joined.value) };
    }
    if (known?.way.kind === "device") return away(NOT_A_PROGRAM);
    // An agent that never heard its answer joins again with the same token and is the same member.
    if (known !== undefined) {
      if (programs.agentLinked(known.member.id)) return running(known.member);
      return { answer: welcome(known.member) };
    }
    const invited = invitations.check(who.code, who.name);
    if (!invited.ok) return away(notInvited(invited.why, noInvitationFor(who.name)));
    // The home of an agent that was removed has no member any more, and joins as a new one.
    if (who.member?.roster === roster.id && invited.member !== who.member.id && roster.member(who.member.id) !== undefined) {
      return away(`Invitation for ${invited.name} belongs to a different agent than this home.`);
    }
    if (invited.member !== null) {
      const replaced = roster.replaceToken(invited.member, who.token);
      if (replaced.kind === "refused") return passOn(replaced);
      const { member, replacedWay } = replaced.value;
      invited.spend(member.id);
      if (replacedWay !== undefined) {
        host.revoke({ way: replacedWay }, context);
        programs.dropAgent(member.id);
      }
      return { answer: welcome(member) };
    }
    const joined = roster.join(invited.name, who.token);
    if (joined.kind === "refused") return passOn(joined);
    invited.spend(joined.value.id);
    return { answer: welcome(joined.value) };
  };

  const invitation = (who: Extract<Who, { kind: "invitation" }>, door: Door): Greeted => {
    if (door !== "entry") return away("An invitation is for the gateway's entry.");
    const invited = invitations.memberFor(who.code, who.name);
    if (!invited.ok) return away(notInvited(invited.why, noInvitationFor(who.name)));
    if (invited.member === null) return { answer: welcome(null) };
    const member = roster.member(invited.member);
    // Removing an agent drops its unused invitations, so this one was used by an agent that has been removed since.
    return member === undefined ? away(CODE_USED) : { answer: welcome(member) };
  };

  /** The web client's link at the page's door, as the device whose token the browser's cookie keeps. */
  const page = (who: Who, kept: string | undefined): Greeted => {
    if (who.kind !== "client" || who.token !== null) return away(ONLY_THE_PAGE);
    if (kept === undefined) return away(BROWSER_NOT_IN);
    const found = roster.recognize(kept);
    if (found?.way.kind !== "device") return away(BROWSER_UNKNOWN, "unknown_token");
    const principal: Principal = { kind: "person", member: found.member.id, way: found.way };
    return { answer: welcome(found.member), take: (linked) => host.accept(linked.link, { principal }, context) };
  };

  /**
   * The program a hello says it is, read leniently since another release may
   * say it differently, when the gateway can tell which: an agent by a token the
   * roster knows, or the chat server on the gateway's own socket.
   */
  const programIn = (raw: unknown, door: Door | "page"): { kind: "agent"; member: Member } | { kind: "chat" } | undefined => {
    const who = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).who : undefined;
    if (typeof who !== "object" || who === null) return undefined;
    const { kind, token } = who as Record<string, unknown>;
    if (kind === "chat") return door === "socket" ? { kind: "chat" } : undefined;
    if (kind !== "agent" || typeof token !== "string") return undefined;
    const found = roster.recognize(token);
    return found?.way.kind === "token" ? { kind: "agent", member: found.member } : undefined;
  };

  /**
   * The hello in `raw`, which came in by `door`, or what is answered to one of
   * a release that can't link with this one, which the roster then lists when
   * it can tell the program, or to one that can't be read: from a later release
   * of the major, that asks for something this one doesn't serve, or from
   * something that isn't Shrimpy.
   */
  const read = (raw: unknown, door: Door | "page"): { hello: Hello } | { greeted: Greeted } => {
    const said = takeHello(raw, ANSWERING);
    if ("hello" in said) return said;
    if (said.apart !== undefined) {
      const program = programIn(raw, door);
      if (program?.kind === "agent") programs.turnAway({ kind: "agent", name: program.member.name, member: program.member.id, ...said.apart });
      if (program?.kind === "chat") programs.turnAway({ kind: "chat", name: "chat", member: null, ...said.apart });
    }
    return { greeted: away(said.away) };
  };

  return {
    greet: (door) => (raw, _headers, again) => {
      const said = read(raw, door);
      if ("greeted" in said) return said.greeted;
      const { hello } = said;
      const { who } = hello;
      switch (who.kind) {
        case "client":
          return client(who.token, door);
        case "agent":
          return hello.machine === null ? away(NO_MACHINE) : agentProgram(who, hello.shrimpy, hello.machine, door, again);
        case "chat":
          return hello.machine === null ? away(NO_MACHINE) : chatProgram(hello.shrimpy, hello.machine, door);
        case "join":
          return join(who, hello.machine, door);
        case "invitation":
          return invitation(who, door);
      }
    },
    greetPage: (raw, kept) => {
      const said = read(raw, "page");
      return "greeted" in said ? said.greeted : page(said.hello.who, kept);
    },
    letBrowserIn: (code, label) => {
      const token = newToken();
      const joined = letDeviceIn(code, token, label);
      return joined.kind === "refused" ? { answer: { ...turnAway(joined.words), reason: joined.reason } } : { answer: welcome(joined.value), token };
    },
  };
}
