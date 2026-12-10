# SOP-00 · Three-State Verdict & Active Visual Zooming Protocol

1. **Active Visual Zooming Before Abstention**:
   - If initial OCR scan reports `clarity_score < 0.75` or small/dense label font on a critical field, MUST invoke `inspect_visual_region(file_id, bbox, deglare=true)` at least once to inspect the high-resolution cropped region.
2. **Three-State Verdict (`PASS | REJECT | UNCERTAIN`)**:
   - `PASS`: All required cross-material fields are legible (`clarity_score >= 0.65`) and consistent within tolerance.
   - `REJECT`: Legible evidence proves an explicit contradiction or banned claim.
   - `UNCERTAIN`: Even after `inspect_visual_region` crop & de-glare, a critical field remains unreadable (`clarity_score < 0.65`), occluded, or missing a page. **Never output `PASS` or `REJECT` on unreadable critical fields.**
3. **Mandatory `EvidenceAnchor`**:
   - Every `RuleResult` MUST bind at least one normalized `[x1, y1, x2, y2]` bounding box and verbatim `quote` (enforced by `StopGateHook`).
