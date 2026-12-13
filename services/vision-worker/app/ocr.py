"""Pixel-only English label OCR. No case IDs, filesystem access or fixture lookup."""
import csv
import io
import subprocess
from collections import defaultdict
from threading import BoundedSemaphore

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from .imaging import clarity, region

MAX_BYTES = 4 * 1024 * 1024
slots = BoundedSemaphore(2)


def decode(raw: bytes) -> Image.Image:
    if not 0 < len(raw) <= MAX_BYTES:
        raise ValueError("Empty or oversized image")
    try:
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG"]) as src:
            if src.width * src.height > 8_000_000 or max(src.size) > 5000 or min(src.size) < 24:
                raise ValueError("Unsupported dimensions")
            if getattr(src, "n_frames", 1) != 1:
                raise ValueError("Single image required")
            return ImageOps.exif_transpose(src).convert("RGB")
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError) as exc:
        raise ValueError("Invalid PNG or JPEG") from exc


def line_clarity(crop: Image.Image, confidence: float) -> float:
    """A white background alone is not glare. Only relax the clipping penalty
    for high-confidence, high-contrast, near-binary text with sharp edges.
    """
    score = clarity(crop)
    if score >= .65 or confidence < .90 or min(crop.size) < 10:
        return score
    gray = np.asarray(crop.convert("L"))
    ink = float(np.mean(gray < 80))
    white = float(np.mean(gray > 245))
    if .08 <= ink <= .52 and white > .4 and white + ink >= .84:
        # Re-evaluate edge detail without penalizing the paper. Never change OCR pixels.
        return max(score, clarity(Image.fromarray(np.minimum(gray, 245))))
    return score


def parse_tsv(tsv: str, image: Image.Image) -> list[dict]:
    lines = defaultdict(list)
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row["level"] != "5" or not (row.get("text") or "").strip():
            continue
        lines[row["block_num"], row["par_num"], row["line_num"]].append(row)
    blocks = []
    for words in lines.values():
        x1, y1 = (min(int(w[k]) for w in words) for k in ("left", "top"))
        x2 = max(int(w["left"]) + int(w["width"]) for w in words)
        y2 = max(int(w["top"]) + int(w["height"]) for w in words)
        if not (0 <= x1 < x2 <= image.width and 0 <= y1 < y2 <= image.height):
            continue
        bbox = [x1 / image.width, y1 / image.height, x2 / image.width, y2 / image.height]
        confidence = round(min(float(w["conf"]) for w in words) / 100, 4)
        blocks.append(dict(quote=" ".join(w["text"] for w in words), bbox=bbox,
                           confidence=confidence,
                           clarity_score=line_clarity(region(image, bbox), confidence)))
    return blocks


def read_image(raw: bytes) -> dict:
    if not slots.acquire(blocking=False):
        raise RuntimeError("OCR busy")
    try:
        image = decode(raw)
        buf = io.BytesIO()
        image.save(buf, format="PNG")
        result = subprocess.run(["tesseract", "stdin", "stdout", "-l", "eng", "--psm", "6", "tsv"],
                                input=buf.getvalue(), capture_output=True, timeout=12, check=True)
        return dict(source="tesseract-eng", width=image.width, height=image.height,
                    blocks=parse_tsv(result.stdout.decode("utf-8"), image))
    finally:
        slots.release()
