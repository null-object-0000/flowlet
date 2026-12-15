import assert from "node:assert/strict";
import test from "node:test";
import { SqliteStorage } from "../../storage/index.ts";
import { reconcileSelectedRoutes } from "../../config/index.ts";
import { captureHeaders, defaultCaptureConfig } from "../log.ts";
import { rewriteModel } from "../http.ts";

test("model rewriting preserves nested fields, large integers and escaped strings", () => {
  const before = String.raw`{"extra":{"model":"old"},"n":9007199254740993,"mo\u0064el" : "old","input":"\"model\":\"old\""}`;
  const next = 'a"b\\c';
  assert.equal(rewriteModel(Buffer.from(before), next, "openai").toString(), before.replace(': "old"', ': ' + JSON.stringify(next)));
  const duplicate = '{"model":"a","model":"b"}';
  assert.equal(rewriteModel(Buffer.from(duplicate), "c", "openai").toString(), '{"model":"a","model":"c"}');
});

test("legacy opt-out never stores authentication headers", () => {
  for (const request of [true, false]) {
    const result = captureHeaders({ Authorization: "secret", "X-API-KEY": "secret", Cookie: "secret", "Set-Cookie": ["secret"], Accept: "ok" },
      { ...defaultCaptureConfig(), redact_sensitive_headers: false }, request);
    assert.ok(result && !result.includes("secret") && result.includes("ok"));
  }
});

test("account and route snapshot roll back together and empty selection stays empty after reconciliation", () => {
  const storage = new SqliteStorage(":memory:");
  try {
    const model = "deepseek-v4.1-flash-1214";
    const account = { id: "a", name: "a", channel_id: "deepseek", enabled: true, api_key: "fixture", synced_models: [model], exposed_models: [model] };
    const channels = [{ id: "deepseek", supported_protocols: ["openai"] }];
    const routes = reconcileSelectedRoutes([], [account], channels);
    assert.equal(routes.length, 1);
    storage.saveChannelAccounts([account], routes);
    const empty = { ...account, exposed_models: [] };
    assert.throws(() => storage.saveChannelAccounts([empty], [...routes, ...routes]));
    assert.deepEqual(storage.listChannelAccounts()[0]?.exposed_models, [model]);
    assert.equal(storage.listRouteCandidates().length, 1);
    assert.deepEqual(reconcileSelectedRoutes(routes, [{ ...account, exposed_models: null }], channels), routes);
    const kept = { ...routes[0], enabled: false, priority: 9 };
    assert.deepEqual(reconcileSelectedRoutes([kept], [account], channels), [kept]);
    storage.saveChannelAccounts([empty], reconcileSelectedRoutes(routes, [empty], channels));
    assert.deepEqual(storage.listRouteCandidates(), []);
    assert.deepEqual(reconcileSelectedRoutes(routes, storage.listChannelAccounts(), channels), []);
  } finally { storage.close(); }
});
