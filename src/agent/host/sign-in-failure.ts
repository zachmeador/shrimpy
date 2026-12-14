import type { AssistantMessage } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { signInDetail, type TurnFailure } from "../../contracts/agent/index.ts";
import type { ProviderToSignIn, SignInWay } from "./sign-in.ts";

export type SignInPlace =
  | { readonly where: "folder"; readonly id: string; readonly offer: ProviderToSignIn | undefined; readonly way: SignInWay | undefined }
  | { readonly where: "home"; readonly id: string; readonly file: string; readonly way: SignInWay | undefined }
  | { readonly where: "declared"; readonly id: string; readonly file: string };

export type SignInOf = (provider: string) => SignInPlace | undefined;

const NOT_SIGNED_IN = /\bProvider is not configured: (\S+)/;
const NOT_RENEWED = /\bOAuth refresh failed for (\S+?): (.*)/s;
const REQUEST_STATUS = /^(?:[\w .-]+ API error \()?(\d{3})\b/;
const RENEWAL_STATUS = /\((\d{3})\)|\bstatus (\d{3})\b|^(\d{3})\b/;

type Trouble = "missing" | "expired" | "rejected";

export function signInFailure(error: string, failed: AssistantMessage | undefined, signInOf: SignInOf): TurnFailure | undefined {
  const missing = NOT_SIGNED_IN.exec(error)?.[1];
  if (missing !== undefined) return failedSignIn("missing", signInOf(missing));
  const answered = failed?.errorMessage === error ? failed : undefined;
  if (answered === undefined) return undefined;
  const [, expired, why] = NOT_RENEWED.exec(error) ?? [];
  if (expired !== undefined && why !== undefined) {
    if (isRetryableAssistantError(answered)) return { reason: "model_failed", detail: `${expired} sign-in renewal failed: ${why}` };
    return renewalRefused(why) ? failedSignIn("expired", signInOf(expired), why) : undefined;
  }
  return refused(error) ? failedSignIn("rejected", signInOf(answered.provider), error) : undefined;
}

function refused(error: string): boolean {
  const status = REQUEST_STATUS.exec(error)?.[1];
  return status === undefined ? /authenticat/i.test(error) : status === "401";
}

function renewalRefused(why: string): boolean {
  const [, parenthesized, named, leading] = RENEWAL_STATUS.exec(why) ?? [];
  const status = Number(parenthesized ?? named ?? leading);
  return why.includes("invalid_grant") || (status >= 400 && status < 500);
}

function failedSignIn(trouble: Trouble, place: SignInPlace | undefined, said?: string): TurnFailure | undefined {
  return place === undefined ? undefined : { reason: "sign_in_failed", detail: signInDetail(signInTrouble(trouble, place), said, signInFix(place)) };
}

export function signInTrouble(trouble: Trouble, place: SignInPlace): string {
  const { id } = place;
  const file = place.where === "folder" ? "" : ` in ${place.file}`;
  switch (trouble) {
    case "missing":
      if (place.where === "declared") return `No API key for ${id}${file}`;
      return place.where === "home" ? `No ${id} sign-in or API key${file}` : `Not signed in to ${id}`;
    case "expired":
      return `${id} sign-in${file} expired`;
    case "rejected":
      return `${id} rejected the ${place.where === "declared" || place.way === "key" ? "API key" : "sign-in"}${file}`;
  }
}

export function signInFix(place: SignInPlace): string | undefined {
  if (place.where !== "folder") return undefined;
  const { id, offer, way } = place;
  const takes = (wanted: SignInWay): boolean => offer?.ways.some((each) => each.way === wanted) ?? false;
  const command = `on the agent's machine: shrimpy login ${id}`;
  if (way !== "key" && takes("account")) return `${way === undefined ? "Sign in" : "Sign in again"} ${command}`;
  if (takes("key")) return `${way === "key" ? "Add a new key" : "Add a key"} ${command}`;
  return offer?.withheld?.why;
}
