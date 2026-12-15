import { CommandError } from "../types.ts";
import type { WebContext } from "./context.ts";
import { effectiveOpenaiBaseUrl } from "./config-state.ts";
import { findAccount, getUpstream } from "./upstream.ts";

const invalid = CommandError.badRequest;
const round = (value: number) => Number(value.toFixed(10));

export function listOpenAiCosts(ctx: WebContext) {
  return ctx.storage.withDatabase(db => db.prepare("SELECT summary FROM openai_costs").all()
    .map(row => JSON.parse(String(row.summary))));
}

export function clearOpenAiCosts(ctx: WebContext, id: string) {
  ctx.storage.withDatabase(db => db.prepare("DELETE FROM openai_costs WHERE account_id=?").run(id));
  return null;
}

function parsePage(body: string) {
  const error = invalid("OpenAI 费用响应无效或币种不是 USD");
  let page;
  try { page = JSON.parse(body); } catch { throw error; }
  if (!Array.isArray(page?.data) || typeof page.has_more !== "boolean") throw error;
  let total = 0;
  for (const bucket of page.data) {
    if (!Array.isArray(bucket?.results)) throw error;
    for (const item of bucket.results) {
      const amount = item?.amount;
      if (!Number.isFinite(amount?.value) || !/^usd$/i.test(amount.currency)) throw error;
      total += amount.value;
    }
  }
  if (!Number.isFinite(total)) throw error;
  if (page.has_more && (typeof page.next_page !== "string" || !page.next_page.trim())) throw error;
  return { total, next: page.has_more ? String(page.next_page) : null };
}

interface CostInput {
  adminKey?: string | null;
  startDate: string;
  openingBalance: unknown;
}

// Never use model credentials, endpoint overrides or user-controlled redirect targets.
export async function queryOpenAiCosts(ctx: WebContext, id: string, input: CostInput, get = getUpstream) {
  return fetchAndSaveCosts(ctx, id, input, get, false);
}

export async function refreshOpenAiCosts(ctx: WebContext, id: string, get = getUpstream): Promise<boolean> {
  const account = findAccount(ctx.runtimeConfig.snapshot(), id);
  if (account?.channel_id !== "openai-api" || account.enabled !== true || effectiveOpenaiBaseUrl(account)) return false;
  const raw = ctx.storage.withDatabase(db =>
    db.prepare("SELECT summary FROM openai_costs WHERE account_id=?").get(id)?.summary);
  if (!raw) return false;
  const { startDate, openingBalance } = JSON.parse(String(raw));
  try {
    await fetchAndSaveCosts(ctx, id, { startDate, openingBalance }, get, true);
  } catch (error) {
    // Keep the last successful timestamp and never attach upstream bodies or transport errors.
    const reason = error instanceof CommandError ? error.message : "组织费用同步失败";
    ctx.storage.withDatabase(db => db.prepare(`UPDATE openai_costs
      SET summary=json_set(summary, '$.syncError', ?) WHERE account_id=? AND summary=?`)
      .run(reason, id, raw));
    throw error;
  }
  return true;
}

async function fetchAndSaveCosts(ctx: WebContext, id: string, input: CostInput, get: typeof getUpstream, automatic: boolean) {
  const account = findAccount(ctx.runtimeConfig.snapshot(), id);
  if (account?.channel_id !== "openai-api" || effectiveOpenaiBaseUrl(account) !== null) {
    throw invalid("仅官方 OpenAI API 账号支持组织费用查询");
  }
  const { startDate, openingBalance } = input;
  const start = Date.parse(startDate + "T00:00:00Z");
  const end = Math.floor(Date.now() / 1000);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !Number.isFinite(start)
    || new Date(start).toISOString().slice(0, 10) !== startDate || start < 0 || start / 1000 >= end) {
    throw invalid("请选择有效的 UTC 起算日");
  }
  if (openingBalance !== null && (typeof openingBalance !== "number" || !Number.isFinite(openingBalance))) {
    throw invalid("期初余额必须为有效的美元金额");
  }
  const existing = ctx.storage.withDatabase(db =>
    db.prepare("SELECT ciphertext FROM openai_costs WHERE account_id=?").get(id)?.ciphertext);
  let key = input.adminKey?.trim();
  if (!key && existing) {
    try { key = ctx.secrets.decrypt(String(existing)); }
    catch { throw invalid("无法解密，请重新填写 Admin API Key"); }
  }
  if (!key || /\s/.test(key) || key === account.api_key) throw invalid("请单独填写 OpenAI Admin API Key");
  const url = new URL("https://api.openai.com/v1/organization/costs");
  url.searchParams.set("start_time", String(start / 1000));
  url.searchParams.set("end_time", String(end));
  url.searchParams.set("bucket_width", "1d");
  url.searchParams.set("limit", "180");
  let cost = 0;
  const cursors = new Set<string>();
  const deadline = Date.now() + 55_000;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw invalid("费用查询超时，请缩短查询范围");
    const response = await get(url.href, {
      timeoutMs: Math.min(remaining, 15_000),
      headers: { authorization: "Bearer " + key },
      proxy: ctx.upstreamProxy,
      channelId: "openai-api",
      useUpstreamProxy: account.use_upstream_proxy as boolean | null,
    }).catch(() => { throw invalid("连接 OpenAI 费用接口失败，请检查网络或代理"); });
    if (response.status !== 200) {
      if ([401, 403].includes(response.status)) throw invalid("请检查 Admin API Key 和组织费用读取权限");
      throw invalid("OpenAI 费用查询失败，HTTP " + response.status);
    }
    const page = parsePage(response.body);
    cost += page.total;
    if (!page.next) break;
    if (cursors.size >= 30 || cursors.has(page.next)) throw invalid("费用分页异常，请缩短查询范围");
    cursors.add(page.next);
    url.searchParams.set("page", page.next);
  }
  const estimate = openingBalance === null ? null : round(openingBalance - cost);
  if (!Number.isFinite(cost) || (estimate !== null && !Number.isFinite(estimate))) throw invalid("费用金额异常");
  const summary = { accountId: id, startDate, openingBalance, cost: round(cost), estimate, asOf: new Date(end * 1000).toISOString() };
  // A refresh only changes the summary. Keep the ciphertext as the revision
  // checked by concurrent manual edits, which always replace it on save.
  if (existing && automatic) {
    ctx.storage.withDatabase(db => db.prepare(`UPDATE openai_costs SET summary=?
      WHERE account_id=? AND ciphertext=? AND EXISTS (
        SELECT 1 FROM channel_accounts WHERE id=? AND enabled=1 AND channel_id='openai-api'
      )`).run(JSON.stringify(summary), id, existing, id));
    return summary;
  }
  const ciphertext = ctx.secrets.encrypt(key);
  ctx.storage.withDatabase(db => {
    // An in-flight query must not recreate a deleted key or overwrite a newer result.
    const result = db.prepare(`INSERT INTO openai_costs(account_id,ciphertext,summary)
      SELECT id,?,? FROM channel_accounts WHERE id=? AND channel_id='openai-api'
      AND (SELECT ciphertext FROM openai_costs WHERE account_id=?) IS ?
      ON CONFLICT(account_id) DO UPDATE SET ciphertext=excluded.ciphertext, summary=excluded.summary`)
      .run(ciphertext, JSON.stringify(summary), id, id, existing ?? null);
    if (!result.changes) throw invalid("账号或费用设置已变化，请重新打开账号");
  });
  return summary;
}
