import type { DatabaseSync } from "node:sqlite";
import type { JsonRow } from "../types.ts";

// Counts attempts per account, final outcomes per public model. Only finished
// requests enter the success denominator. Never read capture frames here.
export function activity(db: DatabaseSync, scope: string): JsonRow[] {
  const recent = "r.created_at >= datetime('now','-24 hours')";
  const finished = "(r.is_stream = 0 OR r.duration_ms IS NOT NULL OR r.error_message IS NOT NULL OR r.status >= 400)";
  const ok = "CASE WHEN r.status BETWEEN 200 AND 399 AND r.error_message IS NULL THEN 1 ELSE 0 END";
  if (scope === "tasks") {
    const rows = db.prepare(`WITH task AS (SELECT r.agent_type agent, coalesce(nullif(r.parent_agent_session_id,''),r.agent_session_id) id,
      count(*) requests, sum(1-(${ok})) errors, sum(u.total_tokens) tokens, count(u.total_tokens) measured,
      r.upstream_model model, sum(u.estimated_cost) cost, count(u.estimated_cost) priced, max(u.total_tokens) peak,
      sum(CASE WHEN r.fallback_count>0 THEN 1 ELSE 0 END) retries, max(r.created_at) last
      FROM request_logs r LEFT JOIN usage_records u ON u.request_id=r.request_id
      WHERE ${recent} AND ${finished} AND r.is_last_attempt=1 AND r.agent_type IS NOT NULL AND r.agent_session_id <> ''
      GROUP BY 1,2,r.upstream_model)
      SELECT agent,id,sum(requests) requests,sum(errors) errors,sum(tokens) tokens,
        sum(measured) measured,sum(priced) priced,max(peak) peak,sum(retries) retries,max(last) last,
        json_group_array(json_object('upstream_model',model,'amount',cost)) costs
      FROM task GROUP BY agent,id ORDER BY tokens DESC,last DESC LIMIT 100`).all();
    return rows.map(row => ({ ...row, costs: JSON.parse(String(row.costs)) }));
  }
  const account = scope === "accounts";
  const field = account ? "r.account_id" : "r.virtual_model";
  return db.prepare(`WITH samples AS (
    SELECT ${field} id, ${ok} ok, r.duration_ms elapsed, r.status, r.created_at,
      row_number() OVER (PARTITION BY ${field} ORDER BY r.created_at DESC, r.rowid DESC) seq
    FROM request_logs r WHERE ${recent} AND ${finished} AND ${field} IS NOT NULL
      ${account ? "" : "AND r.is_last_attempt=1"}
  ) SELECT id, count(*) requests, sum(ok) successes, round(avg(elapsed)) latency,
    max(created_at) last, max(CASE WHEN seq=1 THEN status END) status,
    coalesce(min(CASE WHEN ok=1 THEN seq END)-1,count(*)) failures
    FROM samples GROUP BY id`).all();
}
