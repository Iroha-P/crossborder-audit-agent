# RULE R-COSM-005 (v2.0) · Cosmetics INCI Ingredients & Prohibited Drug Claims

- **Scope**: `COSMETICS`.
- **Mandatory Checks**:
  1. Full `INCI / Ingredients` list and dual metric/US net weight (`mL / fl. oz.`) on `PACKAGE_IMG`.
  2. Zero unapproved medical/therapeutic drug claims (e.g., `cures eczema`, `FDA approved drug`); any hit -> `REJECT` with exact text bounding box.
