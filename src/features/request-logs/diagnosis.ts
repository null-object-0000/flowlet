import type { RequestLogRow } from "../../domains/request-log/types";
import { isPreRoutingFailure, isSuccessfulLog } from "./logPresentation";

export function diagnosis(row: RequestLogRow) {
  if (isSuccessfulLog(row)) return row.fallback_count > 0 ? "回退后成功，可查看前一次尝试的失败原因。" : "请求成功";
  if (row.route_reason === "stream_rate_limited") return "上游在流式响应中报告限流，账号已进入冷却。";
  if (row.route_reason === "rate_limit_exceeded") return "所有匹配账号都在冷却，本次请求未发往上游。请按 Retry-After 重试。";
  const evidence = [row.route_reason, row.error_message].join(" ").toLowerCase();
  if (/model_not_exposed/.test(evidence)) return "未开放此模型，请检查模型名称及账号勾选项。";
  if (/files_api_pin_missed/.test(evidence)) return "文件绑定账号不可用，请检查上传文件所用账号与模型权限。";
  if (/context_length_exceeded|maximum context length|too many tokens/.test(evidence)) return "上下文超过模型上限，请压缩历史消息或新建会话。";
  if (/insufficient_quota|insufficient.balance|余额不足|quota.exceeded/.test(evidence) || row.status === 402) return "余额或配额不足，请核对资源包和重置时间。";
  if (/enotfound|eai_again/.test(evidence)) return "域名解析失败，请检查渠道地址和 DNS。";
  if (/econnrefused/.test(evidence)) return "连接被拒绝，请检查上游地址、端口和代理出口。";
  if (/etimedout|timeout|timed out/.test(evidence)) return "请求超时，请检查网络和上游响应时间。";
  if (/certificate|cert_has_expired/.test(evidence)) return "证书校验失败，请检查渠道域名和证书有效期。";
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
    diagnosis: diagnosis(row),
    first_token_ms: row.ttft_ms == null ? null : Number(row.ttft_ms),
    first_byte_ms: row.ttfb_ms == null ? null : Number(row.ttfb_ms),
    tokens: row.total_tokens == null ? null : Number(row.total_tokens),
    routed: Boolean(row.account_id), streaming: Boolean(row.is_stream),
  })), null, 2);
}
