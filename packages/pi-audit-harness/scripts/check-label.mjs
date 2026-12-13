import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const fixtures = new URL("../../../datasets/label-probe/", import.meta.url);
const inputs = JSON.parse(readFileSync(new URL("manifest.json",fixtures)));
const endpoint = "http://127.0.0.1:" + (process.env.HARNESS_PORT || "18000") + "/api/v1/audit/label";
const submit = (fiber,body,type="image/png") => fetch(endpoint+"?fiber="+fiber,
  {method:"POST",body,headers:{"Content-Type":type},redirect:"error",signal:AbortSignal.timeout(20000)});
for (const row of inputs) {
  const data = readFileSync(new URL(row.file,fixtures));
  assert.equal(createHash("sha256").update(data).digest("hex"),row.sha256);
  const response = await submit(row.fiber,data);
  assert.equal(response.status,200);
  const output = await response.json();
  assert.equal(output.source,"tesseract-eng");
  assert.equal(output.verdict,row.expected,row.file);
  if (row.expected !== "UNCERTAIN") {
    assert.ok(output.anchors.length);
    for(const {bbox:[x,y,r,b],page,quote} of output.anchors){
      assert.equal(page,1);
      assert.match(quote,/%/);
      assert.ok(0<=x && x<r && r<=1 && 0<=y && y<b && b<=1);
    }
  }
  console.log(row.file,output.verdict,output.anchors.map(a=>a.quote));
}
assert.equal((await submit("cotton","not an image")).status,422);
assert.equal((await submit("other","")).status,400);
assert.equal((await submit("silk","data","text/plain")).status,400);
assert.equal((await submit("silk",new Uint8Array(4194305))).status,400);
console.log("HTTP label checks passed.");
