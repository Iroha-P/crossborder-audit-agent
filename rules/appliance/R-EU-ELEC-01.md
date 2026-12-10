# RULE R-EU-ELEC-01 (v2.0) · EU Low-Voltage Appliance CE-LVD & Body Rating Plate

- **Scope**: `SMALL_APPLIANCE` targeting `EU | GLOBAL`.
- **Mandatory Checks**:
  1. Rated voltage across `declaration`, `PACKAGE_IMG` box, `ATTACHED_LABEL` physical body rating plate, and `CERTIFICATE` CE-LVD report must cover `220-240V~ 50/60Hz`. US-only `110-120V` -> `REJECT`.
  2. Physical body rating plate (`ATTACHED_LABEL`) MUST show legible voltage and CE / WEEE symbols. If glare or blur obscures the physical rating plate (`clarity_score < 0.65` even after `inspect_visual_region` crop & de-glare), MUST output `UNCERTAIN` (never pass based on box + certificate alone).
