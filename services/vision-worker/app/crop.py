from pathlib import Path
from uuid import uuid4

from PIL import Image

from .imaging import UPSCALE, contains, enlarge, overlaps, region
from .models import LEGIBLE, CropRequest, CropResponse
from .samples import CaseSamples, SampleError


def save_crop(case_id: str, req: CropRequest, output_dir: Path) -> CropResponse:
    case = CaseSamples(case_id)
    material = case.materials.get(req.file_id)
    if material:
        page = next((item for item in material["pages"] if item["page"] == req.page), None)
        if page is None:
            raise SampleError("Material page not found in sidecar")
        path = case.image_path(page["image_file"])
    elif req.file_url and req.page == 1:
        page = {}
        path = case.url_image(req.file_url)
    else:
        raise SampleError("Material page not found")
    try:
        with Image.open(path) as source:
            image = source.convert("RGB")
    except OSError as exc:
        raise SampleError("Unable to read source image") from exc

    enlarged, score = enlarge(region(image, req.bbox), req.deglare)
    blocks = [block for block in page.get("blocks", []) if overlaps(req.bbox, block["bbox"])]
    # A large crop can include crisp decorations around a damaged field. Measure the
    # covered unreadable candidates themselves so their loss cannot be averaged away.
    blocked = False
    recognized = []
    for block in blocks:
        if not block["is_legible"]:
            blocked = True
            x1, y1, x2, y2 = req.bbox
            bx1, by1, bx2, by2 = block["bbox"]
            overlap = (max(x1, bx1), max(y1, by1), min(x2, bx2), min(y2, by2))
            _, local_score = enlarge(region(image, overlap), req.deglare)
            score = min(score, local_score)
        elif contains(req.bbox, block["bbox"]):
            _, local_score = enlarge(region(image, block["bbox"]), req.deglare)
            if local_score >= LEGIBLE:
                recognized.append(block["quote"])

    name = f"{uuid4().hex}.png"
    enlarged.save(output_dir / name)
    is_legible = score >= LEGIBLE and not blocked
    return CropResponse(
        file_id=req.file_id, page=req.page, bbox=req.bbox, crop_url=f"/crops/{name}",
        upscale_factor=UPSCALE, deglare_applied=req.deglare, post_crop_clarity=score,
        is_legible=is_legible, recognized_text="\n".join(recognized),
    )

