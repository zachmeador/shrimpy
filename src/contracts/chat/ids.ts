import { isId } from "../../lib/ids/index.ts";

export const THREAD_ID_PREFIX = "th";

export const isThreadId = (text: string): boolean => isId(THREAD_ID_PREFIX, text);
