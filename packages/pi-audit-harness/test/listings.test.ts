import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewListing, validListing } from "../src/listingReview.js";
import { reviewLabel, type LabelScan } from "../src/labelReview.js";
import { createHarnessServer } from "../src/server.js";

function row(lines:string[],title="Tee 100% Cotton") {
  return { product_id:"shirt-A", title, lines };
}
test("Evidence keeps order and scopes exceptions to the right object", () => {
  const result = reviewListing(row(["100% Cotton","Ash 92% Cotton, 8% Polyester"],"Navy Tee 100% Cotton"));
  assert.equal(result.reason,"VARIANT");
  assert.equal(result.evidence[1].line,2);
  assert.equal(result.numeric_difference,true);
  assert.equal(reviewListing(row(["Shell 100% cotton","Lining 100% polyester"])).reason,"PART");
  assert.equal(reviewListing(row(["100% polyester"],"100% cotton mattress topper with skirt")).reason,"CATEGORY");
  assert.equal(reviewListing(row(["Not 100% cotton"])).reason,"QUALIFIER");
});
test("Missing, unsupported or partial evidence never implies a matching listing", () => {
  assert.equal(reviewListing(row([])).reason,"MISSING");
  assert.equal(reviewListing(row(["cotton"])).reason,"MISSING");
  assert.equal(reviewListing(row(["99% cotton"])).reason,"MISSING");
  assert.equal(reviewListing(row(["100% Cotton","95% cotton"])).reason,"MISSING");
  assert.equal(reviewListing(row(["100% Cotton"],"100% Cotton and 100% Wool")).reason,"CLAIM");
  assert.equal(reviewListing(row(["100% cotton"],"Cotton Tee")).reason,"CLAIM");
});
test("Shoe size range is not a fiber qualifier, and a numerical difference is not a final verdict", () => {
  const result=reviewListing(row(["92% cotton, 8% polyester"],"Non-slip 100% Cotton socks size 10-13"));
  assert.equal(result.reason,"DIFFERENCE");
  assert.ok(!("verdict" in result));
  const ok=reviewListing(row(["100% cotton"]));
  assert.equal(ok.reason,"MATCH");
  assert.notEqual(ok.fingerprint,result.fingerprint);
  assert.equal(ok.fingerprint,reviewListing(row(["100% cotton"])).fingerprint);
});
test("Pixel label checks retain line context for a human reviewer", () => {
  for(const text of ["SHELL","LINING","EXCEPT GREY","POLYESTER","NOT","HEATHER"]){
    const scan:LabelScan={source:"tesseract-eng",width:600,height:300,blocks:
      ["100% COTTON",text].map(quote=>({quote,confidence:.96,clarity_score:.95,bbox:[.1,.2,.9,.4]}))};
    const res=reviewLabel(scan,"cotton");
    assert.equal(res.verdict,"UNCERTAIN",text);
    assert.equal(res.context[0].quote,text);
    assert.equal(reviewLabel(scan,"cotton","PASS").gate.approved,false);
  }
});
test("Batch route rejects collisions and malformed evidence and retains no server-side decision", async()=>{
  const item = row(["100% Cotton"]);
  assert.equal(validListing({...item,lines:["a\nb"]}),false);
  const server=createHarnessServer();
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    const addr=server.address();
    assert.ok(addr && typeof addr!=="string");
    const post=(body:unknown)=>fetch("http://127.0.0.1:"+addr.port+"/api/v1/audit/listings",
      {method:"POST",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
    for(const bad of [[],[item,item],[{}],[{...item,lines:[1]}],Array(501).fill(item)]) {
      assert.equal((await post(bad)).status,400);
    }
    const res=await post([item]);
    assert.equal(res.status,200);
    assert.equal(res.headers.get("cache-control"),"no-store");
    assert.equal((await res.json() as {items:{reason:string}[]}).items[0].reason,"MATCH");
  } finally {server.close();}
});
test("Wash instructions do not negate the fiber claim",()=>{
  assert.equal(reviewListing(row(["100% Cotton","Do not bleach"])).reason,"MATCH");
  assert.equal(reviewListing(row(["100% Cotton","Do not bleach. Except grey."])).reason,"VARIANT");
});
