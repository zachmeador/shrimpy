import type { Member } from "../../contracts/chat/index.ts";
import type { Store } from "../store/index.ts";

/**
 * Bring the store in line with `members`, the roster now, in one transaction.
 * A member the store has met takes the name the roster has for it, and a
 * channel and a message name their members, so every one a renamed member is
 * in reads the new name from then on. A member the roster no longer has, an
 * agent removed from it, leaves every room, also when it was removed while the
 * chat server was away. Its DMs stay, with what was said in them. Members the
 * store hasn't met are left for when they first come.
 */
export function followRoster(store: Store, members: readonly Member[]): void {
  const onRoster = new Set(members.map((member) => member.id));
  store.transaction((tx) => {
    for (const member of members) {
      const known = tx.member(member.id);
      if (known !== undefined && known.name !== member.name) tx.saveMember(member);
    }
    for (const id of tx.roomMembers()) if (!onRoster.has(id)) tx.leaveRooms(id);
  });
}
