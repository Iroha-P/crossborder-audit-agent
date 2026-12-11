from collections import defaultdict
import json
from pathlib import Path
import re
from urllib.parse import quote, unquote, urlsplit

from PIL import Image

from .extraction import extract_fields
from .imaging import FULL_IMAGE, clarity, region
from .models import Block, LEGIBLE, Material, MaterialScan, PageScan

SAMPLES_ROOT = Path(__file__).resolve().parents[3] / "datasets" / "samples"


class SampleError(ValueError):
    pass


def sample_url(image_path: Path) -> str:
    return "/samples/" + quote(image_path.relative_to(SAMPLES_ROOT).as_posix())


class CaseSamples:
    def __init__(self, case_id: str):
        directory = case_id.lower().replace("-", "_")
        if not re.fullmatch(r"[a-z0-9_]+", directory):
            raise SampleError("Invalid case_id")
        self.directory = (SAMPLES_ROOT / directory).resolve()
        if self.directory.parent != SAMPLES_ROOT or not self.directory.is_dir():
            raise SampleError("Case samples not found")
        sidecar = self.directory / "sidecar_meta.json"
        raw = json.loads(sidecar.read_text(encoding="utf-8")) if sidecar.is_file() else {}
        self.materials = {item["file_id"]: item for item in raw.get("materials", [])}

    def material(self, material: Material) -> dict:
        if material.file_id in self.materials:
            data = self.materials[material.file_id]
            if material.material_type and data["material_type"] != material.material_type:
                raise SampleError("material_type does not match sidecar")
            return data
        if not material.file_url or not material.material_type:
            raise SampleError("Material not found in case")
        path = self.url_image(material.file_url)
        return {**material.model_dump(), "pages": [{"page": 1, "image_file": path.name}]}

    def url_image(self, file_url: str) -> Path:
        path = unquote(urlsplit(file_url).path)
        prefix = f"/samples/{self.directory.name}/"
        if not path.startswith(prefix):
            raise SampleError("file_url must identify an image in the selected case under /samples")
        return self.image_path(path.removeprefix(prefix))

    def image_path(self, image_file: str) -> Path:
        path = (self.directory / image_file).resolve()
        if (path.parent != self.directory or not path.is_file()
                or path.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}):
            raise SampleError("Page image not found")
        return path

    def scan(self, material: Material) -> MaterialScan:
        data = self.material(material)
        cases_pages = {page["page"]: page for page in data["pages"]}
        pages = []
        fields = defaultdict(list)
        block_number = 0
        for number in range(1, max(material.page_count or 1, data.get("page_count") or 1,
                                   max(cases_pages, default=1)) + 1):
            page = cases_pages.get(number, {})
            bbox = page.get("bbox", FULL_IMAGE)
            try:
                path = self.image_path(page.get("image_file", ""))
                with Image.open(path) as source:
                    image = source.convert("RGB")
            except (SampleError, OSError):
                pages.append(PageScan(page=number, bbox=bbox, clarity_score=0,
                                      is_legible=False, blocks=[]))
                continue
            full_score = clarity(image)
            page_score = min(full_score, clarity(region(image, bbox)))
            blocks = []
            for raw in page.get("blocks", []):
                block_number += 1
                score = clarity(region(image, raw["bbox"]))
                is_legible = score >= LEGIBLE and raw["is_legible"]
                blocks.append(Block(
                    file_id=material.file_id, material_type=data["material_type"],
                    block_id=f"Block #{block_number}", page=number, bbox=raw["bbox"],
                    quote=raw["quote"] if is_legible else "", clarity_score=score,
                    confidence=min(score, raw["confidence"]) if is_legible else 0,
                    is_legible=is_legible,
                ))
                if overlaps_target(bbox, raw["bbox"]):
                    page_score = min(page_score, score)
            for key, values in extract_fields(blocks, data["material_type"], image).items():
                fields[key].extend(values)
            pages.append(PageScan(page=number, bbox=bbox, image_url=sample_url(path),
                                  clarity_score=page_score, full_image_clarity=full_score,
                                  is_legible=page_score >= LEGIBLE and page.get("is_legible", True),
                                  blocks=blocks))
        return MaterialScan(file_id=material.file_id, material_type=data["material_type"],
                            clarity_score=min(page.clarity_score for page in pages),
                            is_legible=all(page.is_legible for page in pages),
                            pages=pages, extracted_fields=dict(fields))


def overlaps_target(target, block) -> bool:
    # A line that merely crosses the edge of the target should not change its score.
    center_x = (block[0] + block[2]) / 2
    center_y = (block[1] + block[3]) / 2
    return target[0] <= center_x <= target[2] and target[1] <= center_y <= target[3]
