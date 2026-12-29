import {
  compareShrimpy,
  type Entry,
  HelloRefusedError,
  type Link,
  type Member,
  UnknownAnswerError,
  type Welcome,
  type Who,
} from "../../contracts/gateway/index.ts";
import { sayHello, UnprovenGatewayError } from "../../contracts/gateway/node.ts";
import { asError } from "../../lib/errors/index.ts";
import { formatAddress } from "../../lib/link/index.ts";
import { SHRIMPY_VERSION } from "../../lib/version/index.ts";

/**
 * A join that was tried and failed: the gateway could not be reached, stopped
 * answering, showed another key or turned the join away. The token that was
 * shown is kept, so the same link can be used again while its code is good. A
 * link that does not fit is no such failure: nothing was tried.
 */
export class JoinFailedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "JoinFailedError";
  }
}

/** What a join came to. */
export interface Joined {
  /** Who the gateway says the joiner is: the agent, or you for a machine of yours. */
  member: Member;
  /** The ID of the roster the joiner joined, or null if the gateway sent none. */
  rosterId: string | null;
  /** The version of Shrimpy the gateway runs. */
  gatewayVersion: string;
}

/** How a home or a machine that has joined already joins anew: delete `file`, which keeps the token that joined, and join again. */
export const joinedAlready = (file: string): string => `To join anew, delete ${file} and run this again.`;

/** That the gateway at `where` turned `who` away, with the gateway's words. */
export const notLetIn = (where: string, who: string, words: string): string => `The gateway at ${where} did not let ${who} in: ${words}`;

/**
 * Join the gateway at its entry as `who`, called `named` in what is said, and
 * hang up: the hello goes only to the key the entry names. Gives who the
 * gateway says the joiner is, and the version of Shrimpy it runs. A gateway
 * that can't be reached, that doesn't answer before `signal` aborts, that shows
 * another key, or that turns the join away or lets it in as nobody, is a
 * `JoinFailedError`.
 */
export async function joinGateway(
  entry: Entry,
  who: Extract<Who, { kind: "join" }>,
  named: string,
  signal: AbortSignal | undefined,
): Promise<Joined> {
  const answer = await answerOf(entry, who, named, signal);
  if (answer.you === null) throw new JoinFailedError(`The gateway at ${formatAddress(entry)} let ${named} in as nobody.`);
  return { member: answer.you, rosterId: answer.roster, gatewayVersion: answer.shrimpy };
}

/**
 * The agent already on the roster that the invitation in `link` gives a new
 * token, or that used it, or undefined when it is for a new agent. Nothing is spent. It fails as
 * `joinGateway` does. A gateway of a release from before agents could be
 * renamed can't be asked, and there an agent still has the name it joined with.
 */
export async function invitedMember({ address, fingerprint, code }: Link, name: string, signal: AbortSignal | undefined): Promise<Member | undefined> {
  try {
    return (await answerOf({ ...address, fingerprint }, { kind: "invitation", name, code }, name, signal)).you ?? undefined;
  } catch (error) {
    const refused = error instanceof JoinFailedError && error.cause instanceof HelloRefusedError ? error.cause : undefined;
    if (refused !== undefined && (compareShrimpy(refused.versions.shrimpy, SHRIMPY_VERSION) ?? 0) < 0) return undefined;
    throw error;
  }
}

/** The welcome of the gateway at `entry` to `who`, called `named` in what is said, once it has hung up. */
async function answerOf(entry: Entry, who: Who, named: string, signal: AbortSignal | undefined): Promise<Welcome> {
  const where = formatAddress(entry);
  try {
    const dialed = await sayHello(entry, who, signal === undefined ? {} : { signal });
    dialed.linked.drop();
    return dialed.welcome;
  } catch (error) {
    if (error instanceof HelloRefusedError) throw new JoinFailedError(notLetIn(where, named, error.message), { cause: error });
    if (error instanceof UnknownAnswerError || error instanceof UnprovenGatewayError) {
      throw new JoinFailedError(error.message, { cause: error });
    }
    throw new JoinFailedError(`Could not join the gateway at ${where}: ${asError(error).message}`, { cause: error });
  }
}
