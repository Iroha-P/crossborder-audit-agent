import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewLabel, type LabelScan } from "../src/labelReview.js";

function scan(quote: string, confidence = 0.9, clarity_score = 1): LabelScan {
  return {source:"tesseract-eng", width:500, height:300,
    blocks:[{quote, confidence, clarity_score, bbox:[0.1,0.3,0.8,0.5]}]};
}
test("Single label review preserves the observed quote and only passes an exact match", () => {
  const result = reviewLabel(scan("100% SILK"),"silk");
  assert.equal(result.verdict,"PASS");
  assert.equal(result.anchors[0].quote,"100% SILK");
  assert.equal(reviewLabel(scan("99% SILK / 1% ELASTANE"),"silk").verdict,"REJECT");
  assert.equal(reviewLabel(scan("COTTON 100%"),"silk").verdict,"REJECT");
});
test("Unclear or incomplete evidence goes to manual review", () => {
  for (const input of [scan("SILK"), scan("99% SILK"), scan("NOT 100% SILK"), scan("100% SILK?",0.6),
    scan("100% SILK",0.9,0.64), scan("100% SILK",0.64), scan("50% SILK / 50% SILK")]) {
    assert.equal(reviewLabel(input,"silk").verdict,"UNCERTAIN");
  }
});
test("Contradictory model output is vetoed, never silently replaced with gold", () => {
  const result = reviewLabel(scan("100% SILK"),"linen","PASS");
  assert.equal(result.gate.approved,false);
  assert.equal(result.verdict,"UNCERTAIN");
  assert.equal(result.rule_verdict,"REJECT");
});
