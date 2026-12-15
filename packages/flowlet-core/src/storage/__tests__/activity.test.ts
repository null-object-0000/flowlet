import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SqliteStorage } from "../index.ts";
import { dispatch } from "../../web/commands.ts";
import { protectCapture } from "../privacy.ts";

test("failed attempt and successful fallback count once per task and model", () => {
  const s = new SqliteStorage(":memory:");
  try {
    const base = { request_id:"r", agent_type:"pi", agent_session_id:"child", parent_agent_session_id:"parent", virtual_model:"test", duration_ms:123 };
    s.insertRequestLog({...base, status:429, account_id:"a", is_last_attempt:false});
    s.insertRequestLog({...base, status:200, account_id:"b", fallback_count:1});
    assert.equal(s.activity("models")[0].requests,1);
    assert.equal(s.activity("accounts").find(x=>x.id==="a")?.failures,1);
    assert.equal(s.activity("tasks")[0].id,"parent");
    assert.equal(s.activity("tasks")[0].retries,1);
    assert.equal(s.listRequestLogsPage({search:"parent"}).total,1);
    s.insertRequestLog({ request_id:"unknown",status:200 });
    assert.equal(s.activity("tasks")[0].id,null);
    assert.equal(s.activity("tasks")[0].requests,1);
    assert.equal(s.listRequestLogsPage({session_status:"unassigned"}).total,1);
  } finally { s.close(); }
});

test("privacy preview is non-destructive and cleanup preserves unrelated frames", () => {
  const s = new SqliteStorage(":memory:");
  try {
    const safe = Buffer.from('{"api_key":"test-secret"}').toString("base64");
    const id = s.insertRequestLog({ request_id:"a", status:200, req_body_b64:safe });
    s.insertRequestLog({request_id:"b",status:200,req_body_b64:"YWJj"});
    assert.equal(Buffer.from(String(s.listRequestLogsByRequestId("a")[0].req_body_b64),"base64").toString(),'{"api_key":"[redacted]"}');
    s.database().prepare("UPDATE request_logs SET req_headers_json=? WHERE id=?").run('{"Authorization":"secret"}',id);
    const cursor = Number.MAX_SAFE_INTEGER;
    const preview = s.privacyBatch(cursor,null);
    assert.equal(preview.matches,1);
    assert.throws(()=>s.privacyBatch(cursor,"stale"));
    assert.equal(s.privacyBatch(cursor,null).fingerprint,preview.fingerprint);
    s.privacyBatch(cursor,String(preview.fingerprint));
    assert.equal(s.privacyBatch(cursor,null).matches,0);
    assert.equal(s.listRequestLogsByRequestId("a")[0].req_body_b64,null);
    assert.equal(s.listRequestLogsByRequestId("b")[0].req_body_b64,"YWJj");
    assert.equal(protectCapture({path:"/a?token=secret"}).path,"/a?token=[redacted]");
  } finally { s.close(); }
});

test("concurrent saves reject outdated arrays before persistence", async () => {
  const ctx = {runtimeConfig:{snapshot:()=>({accounts:[{id:"other"}],routes:[{id:"other"}]})}} as unknown as Parameters<typeof dispatch>[0];
  for (const name of ["save_channel_accounts","save_route_candidates"]) {
    await assert.rejects(dispatch(ctx,name,{accounts:[],routes:[],expected:[]}), /其他窗口/);
  }
});

test("abrupt exit rolls back uncommitted log deletion, retains committed captures after restart", () => {
  const dir = mkdtempSync(join(tmpdir(),"flowlet-crash-"));
  try {
    const file = join(dir,"host.sqlite");
    const child = spawnSync(process.execPath,["--input-type=module","-e",`
      import {SqliteStorage} from ${JSON.stringify(new URL("../index.ts",import.meta.url).href)};
      const s = new SqliteStorage(process.argv[1]);
      s.insertRequestLog({request_id:"saved",status:200,req_body_b64:"YWJj"});
      s.database().exec("BEGIN IMMEDIATE; DELETE FROM request_logs");
      process.exit(77);
    `,file]);
    assert.equal(child.status,77,child.stderr.toString());
    const s = new SqliteStorage(file);
    try {
      assert.equal(s.listRequestLogsByRequestId("saved")[0].req_body_b64,"YWJj");
      assert.equal(s.database().prepare("PRAGMA integrity_check").get()?.integrity_check,"ok");
    } finally { s.close(); }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
