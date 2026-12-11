"""Deterministic local vision and compliance operators for the audit harness."""

from base64 import b64encode
from pathlib import Path
from urllib.parse import unquote, urlsplit

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .compliance import Evaluation
from .crop import save_crop
from .models import (
    CropRequest, CropResponse, Material, ScanRequest, ScanResponse,
    ToleranceRequest, ToleranceResponse,
)
from .samples import CaseSamples, SAMPLES_ROOT, SampleError

CROPS_ROOT = Path(__file__).resolve().parents[1] / "crops"
CROPS_ROOT.mkdir(exist_ok=True)

app = FastAPI(title="CrossBorder Vision & Sandbox Worker", version="0.2.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"],
                   allow_headers=["*"])
app.mount("/samples", StaticFiles(directory=SAMPLES_ROOT), name="samples")
app.mount("/crops", StaticFiles(directory=CROPS_ROOT), name="crops")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "worker": "vision-worker"}


@app.post("/api/v1/vision/scan-blocks")
def scan_blocks(req: ScanRequest) -> ScanResponse:
    try:
        case = CaseSamples(req.case_id)
        return ScanResponse(case_id=req.case_id,
                            materials=[case.scan(material) for material in req.materials])
    except SampleError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def crop_case_id(req: CropRequest) -> str:
    if req.case_id:
        return req.case_id
    parts = unquote(urlsplit(req.file_url or "").path).split("/")
    if len(parts) == 4 and parts[1] == "samples":
        return parts[2]
    raise HTTPException(status_code=422, detail="Supply case_id or a /samples/<case_dir>/<file> URL")


@app.post("/api/v1/vision/crop-region")
def crop_region(req: CropRequest) -> CropResponse:
    try:
        return save_crop(crop_case_id(req), req, CROPS_ROOT)
    except SampleError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/v1/vision/crop-and-enhance", include_in_schema=False)
def crop_and_enhance(req: CropRequest) -> dict:
    result = crop_region(req).model_dump()
    result["clarity_score_after"] = result["post_crop_clarity"]
    result["image_base64"] = b64encode((CROPS_ROOT / Path(result["crop_url"]).name).read_bytes()).decode("ascii")
    return result


@app.post("/api/v1/vision/check-tolerance")
@app.post("/api/v1/sandbox/check-tolerance", include_in_schema=False)
def check_tolerance(req: ToleranceRequest) -> ToleranceResponse:
    try:
        case = CaseSamples(req.case_id)
        materials = req.materials
        if materials is None:
            selection = req.extractions.materials if req.extractions else case.materials.values()
            materials = [
                Material.model_validate(item.model_dump() if hasattr(item, "model_dump") else item)
                for item in selection
            ]
        if not materials:
            raise HTTPException(status_code=422, detail="Supply materials for cases without a sidecar")
        scans = [case.scan(material) for material in materials]
    except SampleError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Evaluation(req, scans).run()
