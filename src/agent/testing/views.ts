import type { SessionItem } from "../../contracts/agent/index.ts";
import type { SessionView } from "./attach.ts";

/** The session has answered: it is idle and its last item is a finished answer. */
export function answered(view: SessionView): boolean {
  const last = view.items.at(-1);
  return view.status.activity.kind === "idle" && last?.type === "assistant" && last.ended?.how === "finished";
}

export function assistantItems(view: SessionView): Extract<SessionItem, { type: "assistant" }>[] {
  return view.items.filter((item) => item.type === "assistant");
}

export function toolItems(view: SessionView): Extract<SessionItem, { type: "tool" }>[] {
  return view.items.filter((item) => item.type === "tool");
}
