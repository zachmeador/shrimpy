import type { CommitPublication, Harness } from "@earendil-works/pi-durable";

/**
 * Tell `changed` after each commit that `relevant` picks, outside the commit,
 * so that it may ask the engine again. What it gives back stops the telling.
 */
export function onCommits(harness: Harness, relevant: (publication: CommitPublication) => boolean, changed: () => void): () => void {
  const observation = harness.observeCommits({
    advance(publication) {
      if (relevant(publication)) setImmediate(changed);
    },
    end: () => undefined,
  });
  return () => observation.detach();
}
