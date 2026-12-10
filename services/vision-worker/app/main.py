"""Deterministic Vision & Sandbox Compute Worker for pi-audit-harness (Teammate B expands in TASK-B01)."""
from __future__ import annotations

from typing import Dict, List
from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="CrossBorder Vision & Sandbox Worker", version="0.2.0")


class CropEnhanceRequest(BaseModel):
    file_id: str
    file_url: str
    bbox: List[float] = Field(min_length=4, max_length=4)
    deglare: bool = True


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "worker": "vision-worker"}


@app.post("/api/v1/vision/crop-and-enhance")
def crop_and_enhance(req: CropEnhanceRequest) -> Dict[str, object]:
    is_glare = "blurry" in req.file_url.lower()
    return {
        "file_id": req.file_id,
        "bbox": req.bbox,
        "upscale_factor": 2.5,
        "deglare_applied": req.deglare,
        "clarity_score_after": 0.34 if is_glare else 0.96,
        "is_legible": not is_glare,
    }
