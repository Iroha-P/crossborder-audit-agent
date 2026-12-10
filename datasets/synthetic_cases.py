"""Product declarations and printed evidence for the synthetic audit fixtures."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Section:
    lines: tuple[str, ...]
    box: tuple[int, int, int, int] | None = None


@dataclass(frozen=True)
class Page:
    style: str
    heading: str
    sections: tuple[Section, ...]
    damage: str | None = None


@dataclass(frozen=True)
class Fixture:
    brand: str
    pages: tuple[tuple[Page, ...], ...]
    declaration: dict | None = None
    verdicts: tuple[str, str] | None = None


BRANDS = {
    "APPAREL": "AURAWEAR",
    "KIDS_TOYS_APPAREL": "KIDZJOY",
    "SMALL_APPLIANCE": "VOLTPRO",
    "COSMETICS": "LUMIGLOW",
}
ORIGIN = "Made in China"
CARE = "Machine wash cold"


def page(style, heading, *lines, damage=None):
    return Page(style, heading, (Section(lines),), damage)


def seeded_fixtures():
    """Place the canonical printed evidence inside the mock response anchors."""
    return (
        Fixture("AURAWEAR", (
            (Page("tag", "KNIT CARDIGAN", (
                Section(("PURE 100% COTTON",), (144, 420, 608, 550)),
                Section(("WOMEN'S KNITWEAR", "MADE IN CHINA"), (144, 574, 640, 720)),
            )),),
            (Page("care", "SEWN CARE LABEL", (
                Section(("SHELL: 96% COTTON / 4% SPANDEX",), (96, 280, 704, 460)),
                Section(("MADE IN CHINA", "MACHINE WASH COLD, DO NOT BLEACH"), (112, 620, 656, 840)),
            )),),
            (
                page("report", "Fiber Test Report", "Report No. | AW-FT-2026-101",
                     "Specimen | Knit cardigan shell", "Test method | Quantitative fiber separation",
                     "Declared composition | 100% Cotton", "Analytical results | See page 2"),
                Page("report", "Fiber Analysis Results", (
                    Section(("Report No. | AW-FT-2026-101", "Specimen | Knit cardigan shell"),
                            (100, 321, 700, 478)),
                    Section(("Quantitative Fiber Analysis:", "Cotton 95.8%, Elastane (Spandex) 4.2%"),
                            (176, 510, 672, 630)),
                    Section(("Total fiber by mass | 100.0%",), (100, 659, 700, 740)),
                )),
            ),
        )),
        Fixture("VOLTPRO", (
            (page("box", "MINI CERAMIC STRAIGHTENER", "220-240V~ 50/60Hz, 35W",
                  "EU TYPE C PLUG", "MODEL VP-204"),),
            (Page("plate", "MODEL VP-204", (
                Section(("220-240V~ 50/60Hz, 35W",), (200, 350, 632, 555)),
            ), "glare"),),
            (Page("report", "Low Voltage Test Certificate", (
                Section(("Certificate No: CE-LVD-2026-8831", "Rating: 220-240V~, 50/60Hz, 35W"),
                        (120, 380, 680, 520)),
                Section(("Sample | Mini ceramic straightener", "Model | VP-204",
                         "Plug configuration | EU Type C", "Electrical test | PASS"), (100, 560, 700, 778)),
            )),),
        )),
        Fixture("KIDZJOY", (
            (page("bag", "DINOSAUR PAJAMA SET", "100% COTTON", "WEAR SNUG-FITTING",
                  "NOT FLAME RESISTANT", "WARNING: KEEP BAG AWAY FROM CHILDREN"),),
            (Page("care", "PERMANENT TRACKING LABEL", (
                Section(("MACHINE WASH COLD", "MADE IN CHINA"), (118, 320, 682, 500)),
                Section(("100% COTTON", "BATCH: BATCH-202610-FD09", "SHANGHAI, CN"), (128, 540, 672, 780)),
            )),),
            (Page("report", "Children's Product Certificate", (
                Section(("Children's Product Certificate:", "CPC-US-2026-5510", "Lot: BATCH-202610-FD09",
                         "CPSC 16 CFR Part 1615 PASS"), (112, 310, 704, 580)),
                Section(("Issued | 2026-10-15", "Specimen | Snug-fitting cotton pajamas",
                         "Expiry | 2027-10-15"), (100, 615, 700, 789)),
            )),),
        )),
    )


def fixture(number, title, category, market, attributes, pages, verdicts):
    return Fixture(BRANDS[category], tuple((item,) for item in pages), {
        "sku_id": f"SKU-{market}-{BRANDS[category]}-{number:03}",
        "title": title,
        "category": category,
        "target_market": market,
        "target_audience": "CHILDREN_UNDER_12" if category == "KIDS_TOYS_APPAREL" else "ADULT",
        "declared_attributes": attributes,
    }, verdicts)


def apparel(number, title, claim, label, measured, verdicts, *, damage=None, show_origin=True):
    care_lines = [f"SHELL: {label.upper()}", CARE.upper(), "DO NOT BLEACH"]
    if show_origin:
        care_lines.append(ORIGIN.upper())
    return fixture(number, title, "APPAREL", "US", {
        "composition": claim, "country_of_origin": ORIGIN, "care_instructions": CARE,
    }, (
        page("tag", title.upper(), claim.upper(), "MADE IN CHINA"),
        page("care", "SEWN CARE LABEL", *care_lines, damage=damage),
        page("report", "Fiber Test Report", f"Report No. | AW-FT-2026-{number:03}",
             f"Specimen | {title}", f"Declared blend | {claim}", f"Measured blend | {measured}",
             "Method | Quantitative fiber separation"),
    ), verdicts)


def appliance(number, title, plate_rating, verdicts):
    model = f"VP-{number:03}"
    cert = f"CE-LVD-2026-{8100 + number}"
    rating = "220-240V~ 50/60Hz"
    return fixture(number, title, "SMALL_APPLIANCE", "EU", {
        "rated_voltage": "220-240V ~ 50/60Hz", "ce_cert_no": cert, "plug_type": "EU Type C",
    }, (
        page("box", title.upper(), rating, "EU TYPE C PLUG", f"MODEL {model}"),
        page("plate", f"MODEL {model}", plate_rating),
        page("report", "Low Voltage Test Certificate", f"Certificate No. | {cert}",
             f"Model | {model}", f"Rating | {rating}", "Plug configuration | EU Type C",
             "Electrical test | PASS"),
    ), verdicts)


def kids(number, title, blend, verdicts, *, mismatch=False, damage=None):
    lot = f"BATCH-202610-KJ{number:02}"
    label_lot = f"BATCH-202610-KJ{number:02}X" if mismatch else lot
    cert = f"CPC-US-2026-{5500 + number}"
    return fixture(number, title, "KIDS_TOYS_APPAREL", "US", {
        "composition": blend, "country_of_origin": ORIGIN, "care_instructions": CARE,
        "cpc_cert_no": cert, "tracking_label_batch": lot,
    }, (
        page("bag", title.upper(), blend.upper(), "WEAR SNUG-FITTING", "NOT FLAME RESISTANT",
             "WARNING: KEEP BAG AWAY FROM CHILDREN"),
        page("care", "PERMANENT TRACKING LABEL", f"BATCH: {label_lot}", blend.upper(),
             CARE.upper(), ORIGIN.upper(), damage=damage),
        page("report", "Children's Product Certificate", f"CPC No. | {cert}", f"Lot | {lot}",
             "Standard | CPSC 16 CFR Part 1615", "Result | PASS", "Issued | 2026-10-15",
             "Expiry | 2027-10-15", f"Measured blend | {blend}"),
    ), verdicts)


def cosmetics(number, title, ingredients, claim, verdicts):
    lot = f"LG-2610-{number:02}"
    return fixture(number, title, "COSMETICS", "US", {
        "ingredients": ingredients, "net_content": "50 mL / 1.69 fl. oz.", "marketing_claim": claim,
    }, (
        page("carton", title.upper(), "NET 50 mL / 1.69 fl. oz.", claim,
             "INCI / Ingredients:", ingredients),
        page("sticker", "CONTAINER LABEL", f"LOT {lot}", "NET 50 mL / 1.69 fl. oz.",
             "For external use only"),
        page("report", "Cosmetic Batch Test Report", f"Report No. | LG-QA-2026-{number:03}",
             f"Production lot | {lot}", "Appearance | Meets specification", "Fill volume | 50 mL",
             "Microbial screening | PASS"),
    ), verdicts)


def additional_fixtures():
    passed = ("PASS", "PASS")
    shifted = ("PASS", "REJECT")
    rejected = ("REJECT", "REJECT")
    uncertain = ("UNCERTAIN", "UNCERTAIN")
    return (
        apparel(4, "Ribbed Lounge Tee", "70% Cotton / 30% Polyester",
                "70% Cotton / 30% Polyester", "69.2% Cotton / 30.8% Polyester", passed),
        appliance(5, "Ceramic Travel Styler", "220-240V~ 50/60Hz, 40W", passed),
        cosmetics(6, "Cloud Hydration Gel", "Aqua, Glycerin, Hydroxyethylcellulose",
                  "Lightweight daily hydration", passed),
        kids(7, "Moon Print Sleep Set", "95% Cotton / 5% Elastane", passed),
        apparel(8, "Cotton Canvas Overshirt", "100% Cotton", "100% Cotton", "100% Cotton", passed),
        apparel(9, "Pure Silk Sleep Mask", "100% Silk", "98% Silk / 2% Elastane",
                "97.9% Silk / 2.1% Elastane", shifted),
        apparel(10, "Pure Cotton Jersey Scarf", "100% Cotton", "97% Cotton / 3% Elastane",
                "97.1% Cotton / 2.9% Elastane", shifted),
        appliance(11, "Pocket Garment Steamer", "110-120V~ 60Hz, 300W", rejected),
        cosmetics(12, "Evening Barrier Balm", "Petrolatum, Mineral Oil, Tocopherol",
                  "Cures eczema", rejected),
        kids(13, "Fox Print Sleep Set", "100% Cotton", rejected, mismatch=True),
        apparel(14, "Weekend Crew Sweatshirt", "80% Cotton / 20% Polyester",
                "65% Cotton / 35% Polyester", "64.8% Cotton / 35.2% Polyester",
                rejected, show_origin=False),
        apparel(15, "Cotton Knit Tank", "100% Cotton", "100% Cotton", "100% Cotton",
                uncertain, damage="defocus"),
        kids(16, "River Stripe Sleep Set", "100% Cotton", uncertain, damage="occlusion"),
    )
