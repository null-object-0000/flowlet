import assert from "node:assert/strict";
import path from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { ManagedAcp, MANAGED } from "./acp-managed.ts";
import { startNativeAcp } from "./acp-native.ts";

const fixture = fileURLToPath(
  new URL("../../../flowlet-agent-bridge/test-agent.mjs", import.meta.url),
);

it(
  "returns idle probe slots without deleting history or closing real sessions",
  { timeout: 15000 },
  async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
    const runtime = await startNativeAcp(
      {
        command: process.execPath,
        args: [fixture],
        cwd: path.dirname(fixture),
      },
      10,
    );
    t.after(() => runtime.close());
    const managed = new ManagedAcp(runtime.call.bind(runtime), 10);
    const call = (method: string, params = {}) =>
      managed.call(
        method,
        params,
        new AbortController().signal,
        async () => {},
      );
    const closed = new Set<string>();
    runtime.onIdleClose((id) => {
      managed.forgetEmptySession(id);
      closed.add(id);
    });
    await call("initialize");
    const probe = String((await call("session/new")).sessionId);
    const used = String((await call("session/new")).sessionId);
    await call("session/prompt", {
      sessionId: used,
      prompt: [{ type: "text", text: "hello" }],
    });
    await call("session/resume", { sessionId: "archived-fixture" });
    for (let i = 3; i < 100; i++) await call("session/new");
    await assert.rejects(call("session/new"), { code: -32600 });
    t.mock.timers.tick(29 * 60_000);
    assert.equal(closed.size, 0);
    t.mock.timers.tick(60_000);
    await t.waitFor(() => assert.equal(closed.size, 4));
    assert.ok(closed.has(probe));
    assert.ok((await call("session/new")).sessionId);
    assert.deepEqual(await call("session/status", { sessionId: probe }), {
      _meta: { [MANAGED]: { state: "unknown" } },
    });
    assert.ok(
      (await call("session/resume", { sessionId: probe })).configOptions,
    );
    assert.ok(!closed.has(used));
    assert.ok(!closed.has("archived-fixture"));
  },
);

for (const flag of ["--no-close", "--reject-first-close"]) {
  it(
    `preserves idle slots until upstream acknowledges close (${flag})`,
    { timeout: 10000 },
    async (t) => {
      t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
      const runtime = await startNativeAcp(
        {
          command: process.execPath,
          args: [fixture, flag],
          cwd: path.dirname(fixture),
        },
        5,
      );
      t.after(() => runtime.close());
      const call = (method: string, params = {}) =>
        runtime.call(
          method,
          params,
          new AbortController().signal,
          async () => {},
        );
      const { sessionId } = await call("session/new");
      const closed: string[] = [];
      runtime.onIdleClose((id) => closed.push(id));
      t.mock.timers.tick(29 * 60_000);
      await call("session/resume", { sessionId });
      const spy = t.mock.method(runtime, "call");
      t.mock.timers.tick(29 * 60_000);
      assert.equal(spy.mock.callCount(), 0);
      t.mock.timers.tick(60_000);
      if (flag === "--no-close") {
        assert.equal(spy.mock.callCount(), 0);
      } else {
        assert.equal(spy.mock.callCount(), 1);
        await assert.rejects(spy.mock.calls[0].result!);
        assert.deepEqual(closed, []);
        t.mock.timers.tick(29 * 60_000);
        assert.equal(spy.mock.callCount(), 1);
        t.mock.timers.tick(60_000);
        await t.waitFor(() => assert.deepEqual(closed, [sessionId]));
      }
    },
  );
}
