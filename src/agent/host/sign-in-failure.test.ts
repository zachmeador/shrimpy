import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { type SignInOf, signInFailure } from "./sign-in-failure.ts";

const folder: SignInOf = (id) => ({ where: "folder", id, offer: undefined, way: "account" });

const failureOf = (error: string) => signInFailure(error, fauxAssistantMessage([], { stopReason: "error", errorMessage: error }), folder);

test("only a provider refusing the sign-in is a sign-in failure, as Pi words it, and not a stray 401 or a renewal that may pass", () => {
  for (const error of [
    'OpenAI API error (400): {"message":"Invalid input: expected at most 256 items, got 401","type":"invalid_request_error"}',
    'OAuth refresh failed for openai: OpenAI OAuth token request failed (429): {"error":"too_many_requests"}',
    "OAuth refresh failed for openai: fetch failed: getaddrinfo ENOTFOUND auth.openai.com",
    "OpenAI API error (400): This model's maximum context length is 400000 tokens",
  ]) {
    const failure = failureOf(error);
    assert.notEqual(failure?.reason, "sign_in_failed", error);
    assert.doesNotMatch(failure?.detail ?? "", /shrimpy login/, error);
  }
  for (const error of [
    'OpenAI API error (401): {"message":"Incorrect API key provided: sk-made-up."}',
    'OAuth refresh failed for openai: OpenAI OAuth token request failed (400): {"error":"invalid_grant"}',
    "Your authentication token has expired. Please try signing in again.",
  ]) {
    assert.equal(failureOf(error)?.reason, "sign_in_failed", error);
  }
});
