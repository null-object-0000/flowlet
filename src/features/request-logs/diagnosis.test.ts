import { describe, expect, it } from "vitest";
import type { RequestLogRow } from "../../domains/request-log/types";
import { diagnosis, diagnosticReport } from "./diagnosis";

describe("request diagnosis", () => {
  const row = {
    status: 429, account_id: "secret", account_name: "secret", error_message: "secret", client_protocol: "secret",
    upstream_url: "https://secret", req_headers_json: "secret", req_body_b64: "secret", request_id: "secret",
    fallback_count: 0, attempt_seq: 0, duration_ms: 23,
  } as RequestLogRow;
  it("distinguishes initial failure, account rejection and recovered fallback", () => {
    expect(diagnosis(row)).toContain("配额");
    expect(diagnosis({ ...row, status: 200, route_reason: "stream_rate_limited" })).toContain("流式响应");
    expect(diagnosis({ ...row, route_reason: "rate_limit_exceeded" })).toContain("未发往上游");
    expect(diagnosis({ ...row, status: 401 })).toContain("账号凭据");
    expect(diagnosis({ ...row, status: 401, account_id: null })).toContain("客户端 Token");
    expect(diagnosis({ ...row, status: 200, error_message: null, fallback_count: 1 })).toContain("回退后成功");
  });
  it("never serializes arbitrary request content or identity", () => {
    const report = diagnosticReport([row]);
    expect(report).not.toContain("secret");
    expect(JSON.parse(report)[0]).toMatchObject({ status: 429, duration_ms: 23, protocol: "other" });
  });
});

it("distinguishes evidence from a generic upstream failure without copying the message", () => {
  const row = { status: 500, error_message: "ENOTFOUND private.internal" } as RequestLogRow;
  expect(diagnosis(row)).toContain("DNS");
  expect(diagnosticReport([row])).not.toContain("private.internal");
});
