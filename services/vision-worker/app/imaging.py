from math import ceil, exp, floor

import numpy as np
from PIL import Image, ImageOps

from .models import BBox

UPSCALE = 2.5
FULL_IMAGE = (0.0, 0.0, 1.0, 1.0)


def clarity(image: Image.Image) -> float:
    """Measure text-scale detail, contrast and clipping at the source pixel scale."""
    if min(image.size) < 3:
        return 0.0
    gray = np.asarray(image.convert("L"), dtype=np.float32)
    center = gray[1:-1, 1:-1]
    left, right = gray[1:-1, :-2], gray[1:-1, 2:]
    above, below = gray[:-2, 1:-1], gray[2:, 1:-1]
    gradient = np.sqrt(np.mean((right - left) ** 2 + (below - above) ** 2))
    laplacian = np.sqrt(np.var(left + right + above + below - 4 * center))
    low, high = np.percentile(gray, [5, 95])
    contrast = min((high - low) / 30, 1)
    highlight = max(0, (float(np.mean(gray > 245)) - 0.40) / 0.60)
    detail = 1 - exp(-(0.55 * gradient + 0.45 * laplacian) / 10)
    return round(float(detail * contrast * (1 - highlight) ** 2), 4)


def pixel_box(image: Image.Image, bbox: BBox) -> tuple[int, int, int, int]:
    left, top, right, bottom = bbox
    width, height = image.size
    # Ignore floating-point noise from normalizing exact pixel boundaries.
    x1 = min(width - 1, floor(left * width + 1e-9))
    y1 = min(height - 1, floor(top * height + 1e-9))
    x2 = max(x1 + 1, ceil(right * width - 1e-9))
    y2 = max(y1 + 1, ceil(bottom * height - 1e-9))
    return x1, y1, x2, y2


def region(image: Image.Image, bbox: BBox) -> Image.Image:
    return image.crop(pixel_box(image, bbox))


def contains(outer: BBox, inner: BBox) -> bool:
    return (outer[0] <= inner[0] and outer[1] <= inner[1]
            and outer[2] >= inner[2] and outer[3] >= inner[3])


def overlaps(first: BBox, second: BBox) -> bool:
    return (max(first[0], second[0]) < min(first[2], second[2])
            and max(first[1], second[1]) < min(first[3], second[3]))


def enlarge(image: Image.Image, deglare: bool) -> tuple[Image.Image, float]:
    if deglare:
        # Stretch recoverable midtones while keeping actually clipped highlights clipped.
        stretched = ImageOps.autocontrast(image, cutoff=1, preserve_tone=True)
        clipped = image.convert("L").point(lambda level: 255 if level > 245 else 0)
        enhanced = Image.blend(image, stretched, 0.45).point(lambda level: min(level, 244))
        image = Image.composite(image, enhanced, clipped)
    enlarged = image.resize(
        tuple(ceil(size * UPSCALE) for size in image.size),
        Image.Resampling.BICUBIC,
    )
    # Compare before and after at the same spatial scale.
    return enlarged, clarity(enlarged.resize(image.size, Image.Resampling.LANCZOS))


def crossed_bin(image: Image.Image, ce_box: BBox) -> BBox | None:
    # The synthetic plates print the crossed wheeled bin immediately to the right of CE.
    # Verify both diagonal strokes and the underline at the corresponding scale.
    x1, y1, x2, y2 = ce_box
    width, height = x2 - x1, y2 - y1
    bbox = (x2 + width * 0.4, y1 - height * 0.20,
            x2 + width * 1.18, y2 + height * 0.63)
    if not contains(FULL_IMAGE, bbox):
        return None
    patch = np.asarray(region(image, bbox).convert("L"))
    if min(patch.shape) < 10:
        return None
    rows, cols = patch.shape
    threshold = (int(np.percentile(patch, 10)) + int(np.percentile(patch, 95))) / 2
    if np.percentile(patch, 95) - np.percentile(patch, 10) < 45:
        return None
    ink = patch > threshold
    y = np.linspace(0.04, 0.86, 20) * (rows - 1)
    x = np.linspace(0.04, 0.96, 20) * (cols - 1)
    for diagonal in (x, x[::-1]):
        hits = [ink[max(0, round(r) - 2):round(r) + 3,
                    max(0, round(c) - 2):round(c) + 3].any()
                for r, c in zip(y, diagonal)]
        if np.mean(hits) < 0.75:
            return None
    underline = ink[round(rows * 0.91):].mean(axis=1)
    return bbox if underline.max() >= 0.65 else None
