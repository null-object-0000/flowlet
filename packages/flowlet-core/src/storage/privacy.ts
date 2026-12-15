import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { JsonRow } from "../types.ts";
import { clearBodyDataByLogIds, readCaptureRef } from "./maintenance.ts";
import type { RequestCaptureStore } from "./capture-store.ts";

function scrub(text: string): string {
  return text.replace(/(https?:\/\/)[^/\s@]+@/gi, "$1[redacted]@")
    .replace(/([?&](?:api[_-]?key|access_token|token|secret|password|signature|key)=)[^&#\s"]+/gi, "$1[redacted]")
    .replace(/(Bearer\s+)[a-z0-9._~+/=-]+/gi, "$1[redacted]")
    .replace(/\bsk-[a-z0-9_-]{12,}/gi, "[redacted]")
    .replace(/("(?:api[_-]?key|x-api-key|authorization|cookie|set-cookie|password|client_secret|access_token|refresh_token)"\s*:\s*)"(?:\\.|[^"\\])*"/gi, '$1"[redacted]"');
}

// Work on log copies only. Avoid decoding binary payloads as UTF-8.
export function protectCapture(row: JsonRow): JsonRow {
  const result = { ...row };
  for (const key of ["path","upstream_url","error_message","req_headers_json","res_headers_json","req_body_b64","res_body_b64"]) {
    const value = row[key];
    if (typeof value !== "string") continue;
    if (!key.endsWith("_b64")) {
      result[key] = scrub(value);
      continue;
    }
    const bytes = Buffer.from(value, "base64");
    const text = bytes.toString("utf8");
    if (text.includes("\ufffd")) continue;
    const safe = scrub(text);
    if (safe !== text) result[key] = Buffer.from(safe).toString("base64");
  }
  return result;
}

// A preview is bound to the exact matching rows, including frame checksums.
// The cursor excludes later inserts. Reads never mark corrupt frames.
export function privacyBatch(db: DatabaseSync, store: RequestCaptureStore, cursor: number, confirm: string | null) {
  const rows = db.prepare("SELECT rowid as pos,id,path,upstream_url,error_message,req_headers_json,res_headers_json,req_body_b64,res_body_b64 FROM request_logs WHERE rowid < ? AND (is_stream=0 OR duration_ms IS NOT NULL) ORDER BY rowid DESC LIMIT 50").all(cursor) as JsonRow[];
  const ids: string[] = [];
  let skipped = 0;
  const digest = createHash("sha256");
  for (const row of rows) {
    const id = String(row.id);
    const ref = readCaptureRef(db,id);
    const sources = [row];
    if (ref?.state === "ready" && ref.pointer) {
      try {
        const frame = store.read(ref.pointer);
        if (frame.request_log_id !== id) throw new Error();
        sources.push(frame as unknown as JsonRow);
      } catch { skipped++; continue; }
    }
    if (!sources.some(data => {
      const masked = protectCapture(data);
      return Object.keys(data).some(k => masked[k] !== data[k]);
    })) continue;
    ids.push(id);
    digest.update(JSON.stringify([row,ref?.pointer?.checksum]));
  }
  const fingerprint = digest.digest("hex");
  if (confirm != null) {
    if (confirm !== fingerprint || !ids.length) throw new Error("预览已失效，请重新扫描");
    clearBodyDataByLogIds(db, store, ids, "privacy");
    const update = db.prepare("UPDATE request_logs SET req_headers_json=NULL,res_headers_json=NULL,upstream_url=NULL,path='[redacted]',error_message=CASE WHEN error_message IS NULL THEN NULL ELSE '[redacted]' END WHERE id=?");
    for (const id of ids) update.run(id);
  }
  return { scanned: rows.length, skipped, matches: ids.length, fingerprint, next: rows.length === 50 ? Number(rows.at(-1)?.pos) : null };
}
