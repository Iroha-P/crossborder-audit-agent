// Local HTTP verification, no network other than loopback. No raw listings in the report.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const root = new URL("../../../",import.meta.url);
const hash=data=>createHash("sha256").update(data).digest("hex");
const [,,source,output]=process.argv;
const {items,file_sha256}=JSON.parse(readFileSync(source));
const prior=JSON.parse(readFileSync(new URL("docs/eval_reports/esci-fields.json",root)));
assert.equal(file_sha256,prior.file_sha256);
assert.equal(items.length,prior.counts.distinct_products_with_percent_bullet);
const api="http://127.0.0.1:"+(process.env.HARNESS_PORT||"18010");
async function send(path,body,type="application/json"){
  const res=await fetch(api+path,{method:"POST",body,headers:{"content-type":type},redirect:"error",signal:AbortSignal.timeout(60000)});
  assert.ok(res.ok,path+" "+res.status);
  return res.json();
}
const rows=items.map(({product_id,title,lines})=>({product_id,title,lines}));
const {items:checks}=await send("/api/v1/audit/listings",JSON.stringify(rows));
assert.equal(checks.length,rows.length);
assert.equal(new Set(checks.map(x=>x.fingerprint)).size,rows.length);
checks.forEach((r,i)=>{
  assert.equal(r.product_id,rows[i].product_id);
  assert.deepEqual(r.evidence.map(x=>x.quote),rows[i].lines);
  assert.ok(!("verdict" in r));
});
const summary=rows=>rows.reduce((a,r)=>{a[r.reason]=(a[r.reason]||0)+1;return a;},{});
const diff=checks.filter(r=>r.numeric_difference);
assert.equal(diff.length,prior.results.review_difference);
const labels=[];
for(const [id,expected] of [["white","PASS"],["context","UNCERTAIN"],["range","UNCERTAIN"]]){
  const bytes=readFileSync(new URL("datasets/label-edge/"+id+".png",root));
  const result=await send("/api/v1/audit/label?fiber=cotton",bytes,"image/png");
  assert.equal(result.verdict,expected,id);
  labels.push({id,sha256:hash(bytes),expected,verdict:result.verdict,scope:result.scope,reason:result.reason});
}
const reg=await send("/api/v1/eval/run",JSON.stringify({baseline_version:"v1.0",candidate_version:"v2.0"}));
assert.equal(reg.regression_count,0);
assert.ok(reg.release_gate_passed);
for(const m of [reg.baseline_metrics,reg.candidate_metrics]){
  assert.equal(m.total_cases,16);
  assert.equal(m.verdict_accuracy,1);
}
const report={file_sha256,inputs_sha256:hash(JSON.stringify(rows)),version:checks[0].version,
 records:checks.length,unique_texts:new Set(rows.map(r=>r.lines.join("\n"))).size,
 primary_reason:summary(checks),numeric_differences:summary(diff),
 code:Object.fromEntries(["packages/pi-audit-harness/src/listingReview.ts","packages/pi-audit-harness/src/labelReview.ts",
   "services/vision-worker/app/ocr.py"].map(f=>[f,hash(readFileSync(new URL(f,root)))])),
 labels,regression:{cases:reg.case_diffs.length,regressions:reg.regression_count}};
console.log(JSON.stringify(report,null,2));
if(output) writeFileSync(output,JSON.stringify({items:rows},null,2)+"\n",{flag:"wx"});
