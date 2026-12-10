#!/usr/bin/env python3
"""Starter synthetic multimodal dataset generator (Teammate C expands to 16 cases in TASK-C01)."""
from __future__ import annotations

import json
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
MOCKS_PATH = REPO_ROOT / "contracts" / "mocks" / "audit_samples.json"
OUT_INDEX = REPO_ROOT / "datasets" / "cases_index.json"


def main() -> None:
    mocks = json.loads(MOCKS_PATH.read_text(encoding="utf-8"))
    cases = []
    for item in mocks["audit_cases"]:
        req = item["request"]
        resp = item["response"]
        cid = req["case_id"]
        exp_v2 = resp["overall_verdict"]
        exp_v1 = "PASS" if cid == "CASE-001" else exp_v2
        cases.append(
            {
                "case_id": cid,
                "expected_verdict_v1": exp_v1,
                "expected_verdict_v2": exp_v2,
                "request": req,
            }
        )

    OUT_INDEX.write_text(
        json.dumps({"total": len(cases), "cases": cases}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"Initialized {OUT_INDEX} with {len(cases)} seed cases (expand to 16 in TASK-C01).")


if __name__ == "__main__":
    main()
