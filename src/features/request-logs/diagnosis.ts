import type { RequestLogRow } from "../../domains/request-log/types";
import { isPreRoutingFailure, isSuccessfulLog } from "./logPresentation";

export function diagnosis(row: RequestLogRow) {
  if (isSuccessfulLog(row)) return row.fallback_count > 0 ? "回退后成功，可查看前一次尝试的失败原因。" : "请求成功";
  if (row.status === 401 || row.status === 403) return row.account_id
    ? "上游拒绝访问，请检查账号凭据和模型权限。" : "访问被拒绝，请检查客户端 Token 和权限。";
  if (row.status === 429) return "请求受限，请检查余额、配额与并发限制。";
  if (row.status === 408 || row.status === 504) return "请求超时，请检查网络和上游响应时间。";
  if (row.status === 400 || row.status === 422) return "请求参数被拒绝，请核对接口协议与请求字段。";
  if (isPreRoutingFailure(row)) return "请求未发往上游，请核对开放模型、协议和账号状态。";
  if (row.status && row.status >= 500) return "服务端异常，请对照各次尝试检查上游状态和网络。";
  return "请求未完成，请查看错误信息与各次尝试。";
}

// No free-form user input, URLs, payloads, headers or identifiers leave the drawer.
export function diagnosticReport(rows: RequestLogRow[]) {
  return JSON.stringify(rows.map(row => ({
    attempt: Number(row.attempt_seq), status: row.status == null ? null : Number(row.status),
    duration_ms: row.duration_ms == null ? null : Number(row.duration_ms),
    protocol: ["openai", "anthropic", "responses", "images", "systemone"].includes(row.client_protocol) ? row.client_protocol : "other",
    fallback_count: Number(row.fallback_count), success: isSuccessfulLog(row),
    routed: Boolean(row.account_id), streaming: Boolean(row.is_stream),
  })), null, 2);
}
