import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { migrate } from "../../storage/schema.ts";
import { SecretBox } from "../../storage/secret-box.ts";
import { saveChannelAccounts } from "../../storage/config.ts";
import type { WebContext } from "../context.ts";
import { clearOpenAiCosts, listOpenAiCosts, queryOpenAiCosts, refreshOpenAiCosts } from "../openai-costs.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "flowlet-costs-"));
  const db = new DatabaseSync(":memory:");
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  migrate(db);
  db.exec("DROP TABLE openai_costs");
  const account = { id: "a", enabled: true, channel_id: "openai-api", api_key: "project", use_upstream_proxy: true, base_url_override: "" };
  db.exec("INSERT INTO channel_accounts(id,channel_id,name,api_key,created_at,updated_at) VALUES ('a','openai-api','test','project','','')");
  migrate(db);
  const ctx = {
    storage: { withDatabase: (fn: (db: DatabaseSync) => unknown) => fn(db) },
    runtimeConfig: { snapshot: () => ({ accounts: [account] }) },
    secrets: SecretBox.loadOrCreate(dir),
    upstreamProxy: { enabled: true, url: "http://localhost:1000" },
  } as unknown as WebContext;
  return { ctx, db, account };
}

const input = { adminKey: "secret-admin", startDate: "2025-01-01", openingBalance: 10 };
const page = (value: number, next: string | null = null, currency = "usd") => ({
  status: 200,
  body: JSON.stringify({ data: [{ results: [{ amount: { value, currency } }] }], has_more: !!next, next_page: next }),
});

test("migrates old DB, sums USD pages including credits, encrypts and reuses only the Admin key", async t => {
  const { ctx, db } = setup(t);
  const result = await queryOpenAiCosts(ctx, "a", input, async (url, options) => {
    const u = new URL(url);
    assert.equal(u.origin + u.pathname, "https://api.openai.com/v1/organization/costs");
    assert.equal(u.searchParams.get("start_time"), "1735689600");
    assert.equal(options?.headers?.authorization, "Bearer secret-admin");
    assert.equal(options?.useUpstreamProxy, true);
    assert.equal(options?.proxy, ctx.upstreamProxy);
    return u.searchParams.get("page") === "p+" ? page(-0.1) : page(2.3, "p+");
  });
  assert.equal(result.cost, 2.2);
  assert.equal(result.estimate, 7.8);
  assert.deepEqual(listOpenAiCosts(ctx), [result]);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM openai_costs").all()).includes("secret-admin"));
  const next = await queryOpenAiCosts(ctx, "a", { ...input, adminKey: null, openingBalance: null }, async (_, opts) => {
    assert.equal(opts?.headers?.authorization, "Bearer secret-admin");
    return page(1);
  });
  assert.equal(next.estimate, null);
  saveChannelAccounts(db, []);
  assert.deepEqual(listOpenAiCosts(ctx), []);
});

test("fails closed on rejected keys, bad pages and transport errors without exposing secrets or changing previous results", async t => {
  const { ctx, db, account } = setup(t);
  const result = await queryOpenAiCosts(ctx, "a", input, async () => page(11));
  assert.equal(result.estimate, -1);
  for (const response of [page(0, null, "eur"), page(2, "repeat"), { status: 401, body: "secret-admin" },
    { status: 302, body: "secret-admin" }, { status: 200, body: "{}" }, { status: 200, body: "secret-admin" }]) {
    await assert.rejects(queryOpenAiCosts(ctx, "a", input, async () => response), err => !String(err).includes("secret-admin"));
  }
  await assert.rejects(queryOpenAiCosts(ctx, "a", input, async () => { throw Error("secret-admin"); }), /连接 OpenAI/);
  await assert.rejects(queryOpenAiCosts(ctx, "a", { ...input, startDate: "2025-02-30" }), /UTC/);
  account.base_url_override = "https://example.com";
  await assert.rejects(queryOpenAiCosts(ctx, "a", input), /官方/);
  assert.deepEqual(listOpenAiCosts(ctx), [result]);
  assert.equal(db.prepare("SELECT credential_status FROM channel_accounts").get()?.credential_status, "healthy");
  account.base_url_override = "";
  await assert.rejects(queryOpenAiCosts(ctx, "a", input, async () => {
    clearOpenAiCosts(ctx, "a");
    return page(1);
  }), /已变化/);
  assert.deepEqual(listOpenAiCosts(ctx), []);
  await assert.rejects(queryOpenAiCosts(ctx, "a", { ...input, adminKey: null }), /Admin API Key/);
});

test("background sync keeps the saved UTC baseline, skips ineligible accounts and respects manual changes", async t => {
  const { ctx, account, db } = setup(t);
  const skip = async () => { throw new Error("unexpected request"); };
  assert.equal(await refreshOpenAiCosts(ctx, "a", skip), false);
  await queryOpenAiCosts(ctx, "a", input, async () => page(1));
  const encryptedKey = () => db.prepare("SELECT ciphertext FROM openai_costs WHERE account_id='a'").get()?.ciphertext;
  const original = encryptedKey();
  account.enabled = false;
  assert.equal(await refreshOpenAiCosts(ctx, "a", skip), false);
  account.enabled = true;
  account.base_url_override = "https://example.test";
  assert.equal(await refreshOpenAiCosts(ctx, "a", skip), false);
  account.base_url_override = "";
  assert.equal(await refreshOpenAiCosts(ctx, "a", async (url, options) => {
    assert.equal(new URL(url).searchParams.get("start_time"), "1735689600");
    assert.equal(options?.headers?.authorization, "Bearer secret-admin");
    return page(4.1);
  }), true);
  assert.equal(encryptedKey(), original);
  const saved = listOpenAiCosts(ctx);
  assert.equal(saved[0].estimate, 5.9);
  await assert.rejects(refreshOpenAiCosts(ctx, "a", async () => ({status: 429, body: ""})), /429/);
  assert.deepEqual(listOpenAiCosts(ctx), [{ ...saved[0], syncError: "OpenAI 费用查询失败，HTTP 429" }]);
  await refreshOpenAiCosts(ctx, "a", async () => page(5));
  assert.equal(listOpenAiCosts(ctx)[0].syncError, undefined);
  await refreshOpenAiCosts(ctx, "a", async () => {
    await queryOpenAiCosts(ctx, "a", { ...input, openingBalance: 50 }, async () => page(7));
    return page(2);
  });
  assert.equal(listOpenAiCosts(ctx)[0].estimate, 43);
  await refreshOpenAiCosts(ctx, "a", async () => {
    clearOpenAiCosts(ctx, "a");
    return page(3);
  });
  assert.deepEqual(listOpenAiCosts(ctx), []);
});
