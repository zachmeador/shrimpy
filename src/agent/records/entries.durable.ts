import { defineEntry } from "@earendil-works/pi-durable";

/**
 * A non-waking message posted or edited in a thread while this session was
 * mid-turn. Submitted as a passive Pi `write` entry so the model sees it at
 * the next tool boundary without starting a new turn if the current one ends.
 */
export const HeardEntry = defineEntry<{
  eventId: string;
  seq: number;
  clipped?: true;
}>("shrimpy.heard");
