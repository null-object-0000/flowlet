import assert from "node:assert/strict";
import { test } from "node:test";
import { AccountCooldowns, RateLimitProbe } from "../rate-limit.ts";

test("cooldowns expire independently, honor HTTP dates and bound excessive Retry-After", () => {
  const cooldowns = new AccountCooldowns();
  const now = Date.UTC(2026, 11, 15);
  cooldowns.mark("a", undefined, now);
  cooldowns.mark("b", new Date(now + 45_000).toUTCString(), now);
  assert.equal(cooldowns.remaining("a", now + 29_999), 1);
  assert.equal(cooldowns.remaining("a", now + 30_000), 0);
  assert.equal(cooldowns.remaining("b", now + 30_000), 15_000);
  cooldowns.mark("b", "99999", now);
  assert.equal(cooldowns.remaining("b", now), 300_000);
});

test("SSE rate limits require explicit errors, never matching generated text", () => {
  for (const event of [
    { type: "error", code: "rate_limit_exceeded" },
    { type: "error", error: { type: "rate_limit_error" } },
    { error: { message: "Rate limit reached" } },
    { error: { status: 429 } },
  ]) {
    const probe = new RateLimitProbe();
    for (const byte of Buffer.from("data: " + JSON.stringify(event) + "\r\n\r\n")) probe.push(Buffer.of(byte));
    assert.equal(probe.limited, true);
    assert.equal(probe.committed, false);
  }
  for (const event of [
    { choices: [{ delta: { content: "too many requests" } }] },
    { type: "response.output_text.delta", delta: "rate_limit_exceeded" },
    { type: "error", error: { code: "invalid_request_error" } },
    { type: "unknown" },
  ]) {
    const probe = new RateLimitProbe();
    probe.push(Buffer.from("data: " + JSON.stringify(event) + "\n\n"));
    assert.equal(probe.limited, false);
    assert.equal(probe.committed, true);
  }
});
