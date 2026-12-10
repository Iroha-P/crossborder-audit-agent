#!/usr/bin/env python3
"""Render the synthetic audit materials and mirror them into the web sample tree."""
from __future__ import annotations

import json
import os
import shutil
import time
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

from synthetic_cases import additional_fixtures, seeded_fixtures

ROOT = Path(__file__).resolve().parents[1]
DATASETS = ROOT / "datasets"
SAMPLES = DATASETS / "samples"
WEB_SAMPLES = ROOT / "apps" / "web" / "public" / "samples"
MOCKS = ROOT / "contracts" / "mocks" / "audit_samples.json"
SIZE = (800, 1000)
WIDTH, HEIGHT = SIZE

PALETTES = {
    "AURAWEAR": ("#315853", "#e5d9c7"),
    "KIDZJOY": ("#2e557a", "#f4d484"),
    "VOLTPRO": ("#274e63", "#a8d0d4"),
    "LUMIGLOW": ("#704c63", "#edccd7"),
}
LAYOUTS = {
    "tag": (160, 415, 640, 680),
    "bag": (135, 403, 665, 712),
    "box": (144, 380, 656, 690),
    "carton": (144, 366, 656, 724),
    "care": (118, 324, 682, 728),
    "plate": (200, 393, 632, 546),
    "sticker": (144, 396, 656, 690),
    "report": (96, 315, 704, 778),
}
MATERIALS = (
    ("pkg", "PACKAGE_IMG", {
        "tag": "hangtag", "bag": "polybag_warning", "box": "box_back_panel",
        "carton": "retail_carton",
    }),
    ("lbl", "ATTACHED_LABEL", {
        "care": "sewn_label", "plate": "body_rating_plate", "sticker": "container_label",
    }),
    ("cert", "CERTIFICATE", {"report": "test_report"}),
)
CLARITY = {None: 0.97, "glare": 0.34, "defocus": 0.29, "occlusion": 0.42}


@lru_cache(maxsize=2)
def font_source(bold):
    windows_fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    mac_fonts = Path("/System/Library/Fonts/Supplemental")
    paths = (
        f"DejaVuSans{'-Bold' if bold else ''}.ttf",
        mac_fonts / ("Arial Bold.ttf" if bold else "Arial.ttf"),
        windows_fonts / ("arialbd.ttf" if bold else "arial.ttf"),
        "/usr/share/fonts/truetype/liberation2/LiberationSans-"
        + ("Bold.ttf" if bold else "Regular.ttf"),
    )
    for path in paths:
        try:
            ImageFont.truetype(path, 24)
        except OSError:
            continue
        return path
    return None


@lru_cache(maxsize=96)
def font(size, bold):
    source = font_source(bold)
    if source:
        return ImageFont.truetype(source, size)
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # Older Pillow ships a fixed-size bitmap font.
        return ImageFont.load_default()


def text_mask(text, size, bold):
    face = font(size, bold)
    left, top, right, bottom = face.getbbox(text)
    mask = Image.new("L", (right - left, bottom - top))
    ImageDraw.Draw(mask).text((-left, -top), text, fill=255, font=face)
    mask = mask.crop(mask.getbbox())
    if not isinstance(face, ImageFont.FreeTypeFont):
        scale = size / 11
        mask = mask.resize((round(mask.width * scale), round(mask.height * scale)))
    return mask


def normalized(box):
    return [box[0] / WIDTH, box[1] / HEIGHT, box[2] / WIDTH, box[3] / HEIGHT]


def pixel_box(bbox):
    return tuple(round(value * scale) for value, scale in zip(bbox, (WIDTH, HEIGHT) * 2))


def union(boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes))


def backdrop(highlight, shadow):
    lighting = Image.linear_gradient("L").resize(SIZE)
    return ImageOps.colorize(lighting, highlight, shadow)


class Sheet:
    def __init__(self, image, page_number):
        self.image = image
        self.draw = ImageDraw.Draw(image)
        self.page_number = page_number
        self.blocks = []

    def line(self, text, box, color, size, *, bold=False, centered=False):
        x1, y1, x2, y2 = box
        mask = text_mask(text, size, bold)
        while mask.width > x2 - x1 or mask.height > y2 - y1:
            size -= 1
            mask = text_mask(text, size, bold)
        x = x1 + (x2 - x1 - mask.width) // 2 if centered else x1
        y = y1 + (y2 - y1 - mask.height) // 2
        self.image.paste(color, (x, y, x + mask.width, y + mask.height), mask)
        self.blocks.append({
            "block_id": f"Block #{len(self.blocks) + 1}",
            "page": self.page_number,
            "bbox": normalized((x, y, x + mask.width, y + mask.height)),
            "quote": text,
        })

    def sections(self, spec, color):
        evidence = []
        for section in spec.sections:
            x1, y1, x2, y2 = section.box or LAYOUTS[spec.style]
            row_height = min(66, (y2 - y1) // len(section.lines))
            y = y1 + (y2 - y1 - row_height * len(section.lines)) // 2
            for index, line in enumerate(section.lines):
                top = y + index * row_height
                if spec.style == "report":
                    fill = "#f2f5f1" if index % 2 == 0 else "#e6ece9"
                    self.draw.rectangle((x1, top, x2 - 1, top + row_height),
                                        fill=fill, outline="#738683")
                    if " | " in line:
                        name, value = line.split(" | ", 1)
                        divider = x1 + (x2 - x1) // 3
                        self.draw.line((divider, top, divider, top + row_height), fill="#738683")
                        self.line(name, (x1 + 11, top + 2, divider - 10, top + row_height),
                                  color, 21, bold=True)
                        self.line(value, (divider + 11, top + 2, x2 - 10, top + row_height),
                                  color, 23)
                        evidence.extend(pixel_box(block["bbox"]) for block in self.blocks[-2:])
                        continue
                self.line(line, (x1 + 12, top, x2 - 12, top + row_height), color,
                          30 if spec.style != "report" else 25,
                          bold=index == 0 or spec.style == "plate",
                          centered=spec.style in {"tag", "care", "plate", "sticker"})
                evidence.append(pixel_box(self.blocks[-1]["bbox"]))
        return evidence


def package_sheet(sheet, spec, brand, sku):
    accent, stock = PALETTES[brand]
    d = sheet.draw
    if spec.style == "tag":
        d.rounded_rectangle((114, 132, 701, 893), 27, fill="#333638")
        d.rounded_rectangle((98, 115, 681, 873), 25, fill=stock, outline="#b9ab97", width=3)
        d.rounded_rectangle((116, 136, 663, 852), 15, outline="#958875")
        d.ellipse((374, 152, 426, 204), fill="#b3a593", outline="#514b43", width=3)
        d.ellipse((387, 164, 413, 191), fill="#454440")
        d.line([(392, 178), (365, 101), (306, 36), (334, 0)], fill="#272c2b", width=10)
        d.line([(396, 175), (370, 97), (312, 36), (338, 0)], fill="#827863", width=3)
        d.line((149, 392, 630, 392), fill=accent, width=2)
        sheet.line(brand, (143, 222, 657, 291), accent, 57, bold=True, centered=True)
        sheet.line(spec.heading, (143, 300, 657, 370), "#273431", 31, centered=True)
    else:
        if spec.style == "bag":
            d.rounded_rectangle((68, 107, 731, 909), 28, fill="#c6d0c8", outline="#859998", width=3)
            for y in (131, 145, 872, 887):
                d.line((76, y, 724, y), fill="#f0efe1", width=3)
            d.polygon([(79, 155), (125, 160), (693, 841), (654, 865)], fill="#b9c6bd")
            d.rounded_rectangle((102, 186, 699, 827), 12, fill=stock, outline="#9b896d", width=2)
        else:
            d.polygon([(105, 212), (172, 134), (746, 134), (683, 212)], fill=stock)
            d.polygon([(683, 212), (746, 134), (746, 805), (683, 889)], fill=accent)
            d.rectangle((104, 211, 682, 888), fill=stock, outline="#8d8b86", width=2)
            d.line((121, 863, 666, 863), fill=accent)
        d.rectangle((104, 226, 682, 313), fill=accent)
        sheet.line(brand, (130, 230, 665, 307), "#fff5e5", 49, bold=True)
        sheet.line(spec.heading, (132, 320, 665, 371), "#252f37", 31, bold=True)
    color = "#242b2f"
    bounds = sheet.sections(spec, color)
    # Inventory barcode motif and the corresponding human-readable identifier.
    x = 154
    for char in sku:
        bar = 2 + ord(char) % 5
        d.rectangle((x, 769, x + bar, 792), fill=color)
        x += bar + 5
    sheet.line(sku, (150, 795, 650, 822), color, 16)
    return bounds


def attached_sheet(sheet, spec, brand):
    accent, stock = PALETTES[brand]
    d = sheet.draw
    if spec.style == "plate":
        d.rounded_rectangle((107, 96, 706, 930), 155, fill="#161b20", outline="#656c72", width=4)
        d.rounded_rectangle((140, 135, 670, 891), 117, fill="#343c44", outline="#4d5760", width=3)
        d.rounded_rectangle((172, 254, 645, 738), 19, fill="#222931", outline="#65737c", width=3)
        for x in (190, 627):
            for y in (274, 719):
                d.ellipse((x - 4, y - 4, x + 4, y + 4), fill="#919ca0")
        d.line((201, 550, 615, 550), fill="#627782", width=2)
        sheet.line(brand, (201, 279, 620, 317), "#dce8e7", 36, bold=True)
        sheet.line(spec.heading, (202, 320, 620, 353), "#bfced2", 20)
        plate_ink = "#e2eeee"
        bounds = sheet.sections(spec, plate_ink)
        sheet.line("CE", (262, 566, 336, 647), plate_ink, 54, bold=True)
        # Crossed-out wheeled bin (WEEE) alongside the rating.
        d.polygon([(374, 593), (408, 593), (403, 631), (380, 631)],
                  outline=plate_ink, width=3)
        d.line((371, 589, 410, 589), fill=plate_ink, width=3)
        d.rectangle((384, 583, 397, 589), outline=plate_ink, width=2)
        d.ellipse((400, 631, 406, 637), fill=plate_ink)
        d.line((367, 579, 417, 640), fill=plate_ink, width=3)
        d.line((417, 579, 367, 640), fill=plate_ink, width=3)
        d.line((369, 648, 416, 648), fill=plate_ink, width=4)
        sheet.line("MADE IN CHINA", (202, 666, 620, 699), plate_ink, 18)
        return bounds
    if spec.style == "care":
        d.rounded_rectangle((60, 149, 740, 903), 17, fill="#2b2b29")
        d.rounded_rectangle((74, 136, 726, 887), 12, fill="#e8dfcf", outline="#aba28d", width=2)
        for x in range(82, 720, 5):
            d.line((x, 147, x, 875), fill="#e1d8c7")
        for y in range(151, 876, 7):
            d.line((81, y, 718, y), fill="#ded5c3" if y % 2 else "#ece4d5")
        for x in range(86, 710, 15):
            for y in (166, 856):
                d.line((x, y, x + 8, y - 3), fill="#6f6758", width=2)
    else:
        d.rounded_rectangle((83, 121, 718, 907), 100, fill=accent, outline="#4a3543", width=4)
        d.rounded_rectangle((108, 251, 692, 820), 25, fill=stock, outline="#b194a2", width=2)
    sheet.line(brand, (116, 258 if spec.style == "sticker" else 187, 684,
                       316 if spec.style == "sticker" else 235), accent, 41, bold=True, centered=True)
    sheet.line(spec.heading, (116, 320 if spec.style == "sticker" else 239, 684,
                              374 if spec.style == "sticker" else 275), "#333431", 25, centered=True)
    return sheet.sections(spec, "#222622")


def report_sheet(sheet, spec, brand, sku, page_count):
    accent, _ = PALETTES[brand]
    d = sheet.draw
    d.rectangle((59, 59, 753, 957), fill="#a9adab")
    d.rectangle((48, 47, 744, 946), fill="#f7f6ed", outline="#bbbfb5", width=2)
    d.rectangle((48, 47, 744, 65), fill=accent)
    sheet.line(f"{brand}  /  QUALITY LAB", (96, 91, 704, 134), accent, 29, bold=True)
    sheet.line("SYNTHETIC DEMO DOCUMENT", (96, 142, 704, 172), accent, 17)
    d.line((96, 189, 704, 189), fill=accent, width=2)
    sheet.line(spec.heading, (96, 202, 704, 259), "#263c42", 37, bold=True)
    sheet.line(f"Specimen reference: {sku}", (96, 266, 704, 302), "#475958", 19)
    bounds = sheet.sections(spec, "#1c3238")
    d.line((96, 827, 704, 827), fill=accent)
    sheet.line("DEMO LAB RECORD", (96, 843, 565, 876), accent, 17, bold=True)
    sheet.line(f"PAGE {sheet.page_number} / {page_count}", (569, 843, 704, 876), accent, 17)
    return bounds


def overlaps(a, b):
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def apply_damage(image, damage, evidence):
    if damage == "glare":
        region = (200, 330, 632, 680)  # Frozen mock's active crop.
        mask = Image.new("L", SIZE)
        d = ImageDraw.Draw(mask)
        d.ellipse((168, 305, 677, 714), fill=143)
        d.ellipse((187, 334, 652, 679), fill=255)
        blurred = image.filter(ImageFilter.GaussianBlur(6))
        blurred.paste("#ffffff", (0, 0, WIDTH, HEIGHT), mask.filter(ImageFilter.GaussianBlur(20)))
        return blurred, region, (183, 322, 657, 691)
    if damage == "defocus":
        return image.filter(ImageFilter.GaussianBlur(14)), union(evidence), (0, 0, WIDTH, HEIGHT)
    if damage == "occlusion":
        x1, y1, x2, y2 = evidence[0]
        covered = (x1 - 18, y1 - 11, x2 + 18, y2 + 12)
        left, top, right, bottom = covered
        d = ImageDraw.Draw(image)
        d.polygon([(0, top - 34), (left, top + 9), (right + 70, top - 3),
                   (right + 25, bottom + 22), (0, bottom + 28)], fill="#484440")
        d.polygon([(0, top - 45), (left, top - 2), (right + 63, top - 14),
                   (right + 20, bottom + 10), (0, bottom + 24)], fill="#82796a")
        d.line((0, bottom + 17, right + 17, bottom + 1), fill="#a59a86", width=3)
        return image, covered, (0, top - 45, right + 70, bottom + 29)
    return image, union(evidence), None


def render(spec, brand, sku, page_number, page_count):
    backgrounds = {
        "report": ("#e1e3de", "#bac0bc"),
        "plate": ("#272e36", "#141a25"),
        "care": ("#645e50", "#34362f"),
    }
    image = backdrop(*backgrounds.get(spec.style, ("#b8b5a8", "#626c69")))
    sheet = Sheet(image, page_number)
    if spec.style == "report":
        evidence = report_sheet(sheet, spec, brand, sku, page_count)
    elif spec.style in {"care", "plate", "sticker"}:
        evidence = attached_sheet(sheet, spec, brand)
    else:
        evidence = package_sheet(sheet, spec, brand, sku)
    image, focus, affected = apply_damage(image, spec.damage, evidence)

    for block in sheet.blocks:
        readable = not affected or not overlaps(pixel_box(block["bbox"]), affected)
        block["is_legible"] = readable
        block["confidence"] = CLARITY[None if readable else spec.damage]

    return image, {
        "page": page_number,
        "bbox": normalized(focus),
        "clarity_score": CLARITY[spec.damage],
        "is_legible": spec.damage is None,
        "quality_issue": spec.damage,
        "blocks": sheet.blocks,
    }


def new_request(number, fixture):
    case_dir = f"case_{number:03}"
    materials = []
    for (suffix, kind, names), pages in zip(MATERIALS, fixture.pages):
        name = names[pages[0].style] + ".png"
        materials.append({
            "file_id": f"c{number:03}_{suffix}",
            "material_type": kind,
            "file_name": name,
            "file_url": f"/samples/{case_dir}/{name}",
            "mime_type": "image/png",
            "page_count": len(pages),
        })
    return {
        "case_id": f"CASE-{number:03}",
        "rule_version": "v2.0",
        "declaration": fixture.declaration,
        "materials": materials,
    }


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_case(request, fixture):
    case_id = request["case_id"]
    directory = SAMPLES / case_id.lower().replace("-", "_")
    directory.mkdir(parents=True, exist_ok=True)
    sidecar = {"case_id": case_id, "brand": fixture.brand, "materials": []}
    sku = request["declaration"]["sku_id"]
    if len(request["materials"]) != len(fixture.pages):
        raise ValueError(f"{case_id}: mismatched material count")
    for material, specs in zip(request["materials"], fixture.pages):
        path = directory / material["file_name"]
        page_count = material["page_count"]
        if len(specs) != page_count:
            raise ValueError(f"{case_id}: mismatched page count for {path.name}")
        images, pages = [], []
        for number, spec in enumerate(specs, 1):
            image, page = render(spec, fixture.brand, sku, number, page_count)
            scan = path.with_name(f"{path.stem}_page{number}.png") if path.suffix == ".pdf" else path
            image.save(scan, "PNG", compress_level=3)
            images.append(image)
            page["image_file"] = scan.name
            pages.append(page)
        if path.suffix == ".pdf":
            timestamp = time.gmtime(1796860800)  # Fixed synthetic dataset revision date.
            images[0].save(path, "PDF", save_all=True, append_images=images[1:],
                           resolution=144, quality=94, creationDate=timestamp, modDate=timestamp)
        # The result page is the default focus of the two-page fiber report.
        focus = pages[-1]
        sidecar["materials"].append({
            **material,
            **{key: focus[key] for key in ("page", "bbox", "clarity_score", "is_legible", "quality_issue")},
            "pages": pages,
        })
    write_json(directory / "sidecar_meta.json", sidecar)


def main():
    started = time.perf_counter()
    mocks = json.loads(MOCKS.read_text(encoding="utf-8"))
    expected = {
        item["case_id"]: (item["expected_verdict_v1"], item["expected_verdict_v2"])
        for item in mocks["regression_eval_sample"]["case_diffs"]
    }
    cases = []
    fixtures = (*seeded_fixtures(), *additional_fixtures())
    for number, fixture in enumerate(fixtures, 1):
        if fixture.declaration is None:
            request = mocks["audit_cases"][number - 1]["request"]
            v1, v2 = expected[request["case_id"]]
        else:
            request = new_request(number, fixture)
            v1, v2 = fixture.verdicts
        write_case(request, fixture)
        cases.append({
            "case_id": request["case_id"],
            "expected_verdict_v1": v1,
            "expected_verdict_v2": v2,
            "request": request,
        })
    write_json(DATASETS / "cases_index.json", {"total": len(cases), "cases": cases})
    shutil.copytree(SAMPLES, WEB_SAMPLES, dirs_exist_ok=True)
    print(f"Generated and synced {len(cases)} cases in {time.perf_counter() - started:.2f} s.")


if __name__ == "__main__":
    main()
