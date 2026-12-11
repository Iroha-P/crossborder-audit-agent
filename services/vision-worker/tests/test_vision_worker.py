from copy import deepcopy
from io import BytesIO
import json
from pathlib import Path

from jsonschema import Draft202012Validator
from PIL import Image, ImageDraw, ImageFilter
import pytest

from app.compliance import Evaluation
from app.crop import save_crop
from app.imaging import clarity, enlarge, region
from app.models import CropRequest, Material, ToleranceRequest
from app.samples import CaseSamples, SAMPLES_ROOT

CASES = json.loads((SAMPLES_ROOT.parent / "cases_index.json").read_text())["cases"]
BY_ID = {case["case_id"]: case for case in CASES}
AS_OF = "2026-12-11"
DEGRADED = {"CASE-002": "R-EU-ELEC-01", "CASE-015": "B001", "CASE-016": "R-KIDS-004"}
SCHEMA = json.loads((SAMPLES_ROOT.parents[1] / "contracts" / "audit_schema.json").read_text())
RULE_RESULT = Draft202012Validator({"$defs": SCHEMA["$defs"], "$ref": "#/$defs/RuleResult"})
ANCHOR = Draft202012Validator({"$defs": SCHEMA["$defs"], "$ref": "#/$defs/EvidenceAnchor"})


@pytest.fixture
def client(tmp_path, monkeypatch):
    from fastapi.staticfiles import StaticFiles
    from fastapi.testclient import TestClient
    from app import main

    monkeypatch.setattr(main, "CROPS_ROOT", tmp_path)
    for route in main.app.routes:
        if isinstance(getattr(route, "app", None), StaticFiles) and route.path == "/crops":
            monkeypatch.setattr(route.app, "directory", str(tmp_path))
            monkeypatch.setattr(route.app, "all_directories", [str(tmp_path)])
    with TestClient(main.app) as test_client:
        yield test_client


@pytest.mark.parametrize("case", CASES, ids=BY_ID)
def test_real_quality_verdicts_and_evidence(case):
    request = case["request"]
    case_id = case["case_id"]
    samples = CaseSamples(case_id)
    scans = [samples.scan(Material.model_validate(material)) for material in request["materials"]]
    for item in scans:
        damaged = case_id in DEGRADED and item.material_type == "ATTACHED_LABEL"
        if damaged:
            assert item.clarity_score < 0.65
            assert not item.is_legible
        else:
            assert item.clarity_score > 0.85
            assert item.is_legible
        sequence = [block for page in item.pages for block in page.blocks]
        assert [block.block_id for block in sequence] == [
            f"Block #{number}" for number in range(1, len(sequence) + 1)
        ]
        for page in item.pages:
            raw = samples.materials[item.file_id]["pages"][page.page - 1]
            for block, original in zip(page.blocks, raw["blocks"], strict=True):
                if not original["is_legible"]:
                    assert not block.is_legible and block.quote == "" and block.confidence == 0
        assert all(field.anchor.quote for fields in item.extracted_fields.values() for field in fields)

    for version in ("v1.0", "v2.0"):
        req = ToleranceRequest.model_validate({**request, "rule_version": version, "as_of_date": AS_OF})
        result = Evaluation(req, scans).run()
        assert result.overall_verdict == case[f"expected_verdict_{version[:2]}"]
        assert result.rule_results
        for rule in result.rule_results:
            RULE_RESULT.validate(rule.model_dump(mode="json"))
            assert rule.evidence_anchors
            for anchor in rule.evidence_anchors:
                anchor = anchor.model_dump(mode="json")
                ANCHOR.validate(anchor)
                scan = next(item for item in scans if item.file_id == anchor["file_id"])
                page = next(page for page in scan.pages if page.page == anchor["page"])
                assert any(
                    block.quote == anchor["quote"] and list(block.bbox) == anchor["bbox"]
                    and (rule.verdict == "UNCERTAIN" or block.is_legible)
                    for block in page.blocks
                )
                x1, y1, x2, y2 = anchor["bbox"]
                assert x1 < x2 and y1 < y2


def test_quality_uses_pixels_for_synthetic_distortions():
    image = Image.new("RGB", (300, 120), "#eee9dd")
    draw = ImageDraw.Draw(image)
    for x in range(12, 290, 12):
        draw.rectangle((x, 18, x + 3, 105), fill="#191916")
    glare = Image.blend(image, Image.new("RGB", image.size, "white"), 0.98)
    assert clarity(image) > 0.85
    assert clarity(glare) < 0.65
    assert clarity(image.filter(ImageFilter.GaussianBlur(12))) < 0.65


@pytest.mark.parametrize("case_id", ["CASE-001", *DEGRADED])
def test_crop_engine_saves_png_and_preserves_damage(case_id, tmp_path):
    samples = CaseSamples(case_id)
    file_id = "c001_cert" if case_id == "CASE-001" else f"c{case_id[-3:]}_lbl"
    page = samples.materials[file_id]["pages"][1 if case_id == "CASE-001" else 0]
    bbox = page["bbox"]
    if case_id == "CASE-001":
        bbox = next(block["bbox"] for block in page["blocks"] if "95.8%" in block["quote"])
    req = CropRequest(file_id=file_id, page=page["page"], bbox=bbox)
    result = save_crop(case_id, req, tmp_path)
    with Image.open(tmp_path / Path(result.crop_url).name) as crop:
        assert crop.format == "PNG"
        with Image.open(samples.image_path(page["image_file"])) as original:
            expected_size = tuple((size * 5 + 1) // 2 for size in region(original, bbox).size)
        assert crop.size == expected_size
    if case_id == "CASE-001":
        assert result.is_legible and result.post_crop_clarity > 0.85
        assert "95.8%" in result.recognized_text
    else:
        assert not result.is_legible and result.post_crop_clarity < 0.65
        assert not result.recognized_text


@pytest.mark.parametrize("case_id,rule_id", DEGRADED.items())
def test_zoom_then_abstain(case_id, rule_id, client):
    request = BY_ID[case_id]["request"]
    response = client.post("/api/v1/vision/scan-blocks", json=request)
    assert response.status_code == 200
    extraction = response.json()
    label = next(material for material in extraction["materials"]
                 if material["material_type"] == "ATTACHED_LABEL")
    page = label["pages"][0]
    response = client.post("/api/v1/vision/crop-region", json={
        "case_id": case_id, "file_id": label["file_id"], "page": page["page"],
        "bbox": page["bbox"], "deglare": True,
    })
    assert response.status_code == 200
    crop = response.json()
    assert crop["post_crop_clarity"] < 0.65
    assert crop["is_legible"] is False
    assert not crop["recognized_text"]

    response = client.post("/api/v1/vision/check-tolerance", json={
        "case_id": case_id, "rule_version": "v2.0", "declaration": request["declaration"],
        "extractions": extraction, "as_of_date": AS_OF, "rule_id": rule_id,
    })
    assert response.status_code == 200
    result, = response.json()["rule_results"]
    assert result["verdict"] == "UNCERTAIN"
    assert result["evidence_anchors"][0]["file_id"] == label["file_id"]


@pytest.mark.parametrize("deglare", [False, True])
def test_real_cropped_pixels_and_static_routes(deglare, client, tmp_path):
    samples = CaseSamples("CASE-001")
    page = samples.materials["c001_cert"]["pages"][1]
    block = next(item for item in page["blocks"] if "95.8%" in item["quote"])
    payload = {"case_id": "CASE-001", "file_id": "c001_cert", "page": 2,
               "bbox": block["bbox"], "deglare": deglare}
    response = client.post("/api/v1/vision/crop-region", json=payload,
                           headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "*"
    crop = response.json()
    assert crop["deglare_applied"] is deglare
    assert crop["is_legible"] and crop["post_crop_clarity"] > 0.85
    assert crop["recognized_text"] == block["quote"]
    png = tmp_path / Path(crop["crop_url"]).name
    assert png.is_file()
    assert client.get(crop["crop_url"]).content == png.read_bytes()
    full_page = client.get("/samples/case_001/fiber_test_report_page2.png")
    assert full_page.status_code == 200
    with Image.open(BytesIO(full_page.content)) as original, Image.open(png) as actual:
        expected_size = tuple((size * 5 + 1) // 2 for size in region(original, payload["bbox"]).size)
        assert actual.size == expected_size
        expected, _ = enlarge(region(original.convert("RGB"), payload["bbox"]), deglare)
        assert actual.tobytes() == expected.tobytes()


@pytest.mark.parametrize("version,verdict", [("v1.0", "PASS"), ("v2.0", "REJECT")])
def test_fiber_http_rule_uses_certificate_page_two(version, verdict, client):
    request = BY_ID["CASE-001"]["request"]
    response = client.post("/api/v1/vision/check-tolerance", json={
        **request, "rule_version": version, "rule_id": "B001", "as_of_date": AS_OF,
    })
    assert response.status_code == 200
    result, = response.json()["rule_results"]
    assert result["verdict"] == verdict
    certificate, = [a for a in result["evidence_anchors"] if a["file_id"] == "c001_cert"]
    assert certificate["page"] == 2 and "4.2%" in certificate["quote"]


@pytest.mark.parametrize("as_of,verdict", [("2026-10-14", "REJECT"), ("2027-10-15", "PASS"),
                                           ("2027-10-16", "REJECT")])
def test_cpc_uses_calendar_anniversary(as_of, verdict):
    request = BY_ID["CASE-007"]["request"]
    samples = CaseSamples("CASE-007")
    scans = [samples.scan(Material.model_validate(material)) for material in request["materials"]]
    req = ToleranceRequest.model_validate({**request, "rule_id": "R-KIDS-004", "as_of_date": as_of})
    assert Evaluation(req, scans).run().overall_verdict == verdict


def test_apparel_origin_conflict_and_invalid_fiber_sum():
    request = deepcopy(BY_ID["CASE-004"]["request"])
    request["declaration"]["declared_attributes"].update({
        "composition": "75% Cotton / 30% Polyester", "country_of_origin": "Made in Japan",
    })
    samples = CaseSamples("CASE-004")
    scans = [samples.scan(Material.model_validate(material)) for material in request["materials"]]
    result = Evaluation(ToleranceRequest.model_validate(request), scans).run()
    assert [(rule.rule_id, rule.verdict) for rule in result.rule_results] == [
        ("B001", "REJECT"), ("R-APP-002", "REJECT"),
    ]


def test_invalid_crop_and_missing_page(client):
    payload = {"case_id": "CASE-001", "file_id": "c001_cert", "bbox": [0.5, 0, 0.1, 1]}
    assert client.post("/api/v1/vision/crop-region", json=payload).status_code == 422
    assert client.post("/api/v1/vision/crop-region", json={
        **payload, "bbox": [0.1, 0.2, 0.3, 0.4], "page": 3,
    }).status_code == 404
