from collections import defaultdict
import re

from PIL import Image

from .imaging import crossed_bin
from .models import Block, EvidenceAnchor, ExtractedField, MaterialType

NATURAL = ("cotton", "silk", "wool", "linen", "cashmere", "hemp", "jute",
           "alpaca", "mohair", "ramie", "flax", "bamboo", "merino")
FIBERS = (*NATURAL, "polyester", "spandex", "elastane", "lycra", "nylon",
          "polyamide", "viscose", "rayon", "acrylic", "modal", "lyocell",
          "acetate", "polypropylene", "polyurethane", "elastomultiester")
FIBER = r"\b(?:" + "|".join(FIBERS) + r")\b"
PURE = re.compile(rf"\b(?:pure\s+|all\s+|100\s*%\s*)({FIBER})", re.I)
COMPONENT = re.compile(
    rf"(?P<before>\d+(?:\.\d+)?)\s*%\s*(?P<fiber_after>{FIBER})"
    rf"|(?P<fiber_before>{FIBER})(?:\s*\((?:spandex|elastane)\))?\s+(?P<after>\d+(?:\.\d+)?)\s*%",
    re.I,
)
ORIGIN = re.compile(r"(?:\bmade\s+in\s+|\bcountry\s+of\s+origin\s*:\s*)([a-z][a-z .'-]*)", re.I)
CARE = re.compile(r"\b(?:machine wash|hand wash|dry clean|do not wash|wash)\b.*", re.I)
CPC = re.compile(r"\bCPC-[A-Z0-9]+(?:-[A-Z0-9]+)+\b", re.I)
STANDARD = re.compile(r"16\s*CFR\s*Part\s*161[56]\b|CPSIA\s+Lead\s*(?:&|and)\s*Phthalates", re.I)
BATCH = re.compile(r"^(?:tracking\s+)?(?:batch|lot)(?:\s*(?:no\.?|number))?\s*:\s*(\S+)", re.I)
ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
VOLTAGE = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)\s*(?:V\s*)?[-–—]\s*(\d+(?:\.\d+)?)\s*V\b", re.I)
FREQUENCY = re.compile(r"\b50\s*[/–—-]\s*60\s*Hz\b", re.I)
INCI = re.compile(r"^(?:INCI(?:\s*/\s*Ingredients)?|Ingredients)\s*:\s*(.*)$", re.I)
NET = re.compile(r"\d+(?:\.\d+)?\s*mL\b\s*(?:[/,(]\s*)?\d+(?:\.\d+)?\s*fl\.?\s*oz\b\.?", re.I)
DRUG = re.compile(r"\b(?:cur(?:e|es|ing)\s+eczema|FDA[\s-]+approved\s+drug)\b", re.I)
PERMANENT = re.compile(r"\bpermanent tracking label\b", re.I)


def extract_fields(
    blocks: list[Block], material_type: MaterialType, image: Image.Image,
) -> dict[str, list[ExtractedField]]:
    fields = defaultdict(list)

    def add(name: str, value: str, block: Block) -> None:
        fields[name].append(ExtractedField(value=value, anchor=EvidenceAnchor.model_validate(
            block.model_dump()
        )))

    for i, block in enumerate(blocks):
        if not block.is_legible:
            continue
        quote = block.quote
        label = quote.lower().strip().rstrip(".:")

        # In a report, labels and values can be separate blocks on the same row.
        next_block = blocks[i + 1] if i + 1 < len(blocks) else None
        row_value = None
        if (next_block and next_block.is_legible
                and abs(block.bbox[1] - next_block.bbox[1]) < 0.01
                and next_block.bbox[0] > block.bbox[0]):
            row_value = next_block

        if COMPONENT.search(quote) or PURE.search(quote):
            if material_type != "CERTIFICATE":
                add("composition", quote, block)
            elif (
                i > 0 and blocks[i - 1].is_legible
                and re.search(r"measured blend|quantitative fiber analysis|test result",
                              blocks[i - 1].quote, re.I)
            ) or re.search(r"^(?:measured blend|quantitative fiber analysis|test result)\s*:", quote, re.I):
                add("measured_composition", quote, block)

        for name, pattern, group in (
            ("country_of_origin", ORIGIN, 1), ("care_instructions", CARE, 0),
            ("cpc_cert_no", CPC, 0), ("cpc_standard", STANDARD, 0),
            ("tracking_label_batch", BATCH, 1), ("net_content", NET, 0),
            ("drug_claim", DRUG, 0), ("permanent_tracking_label", PERMANENT, 0),
        ):
            if match := pattern.search(quote):
                add(name, match[group].strip(), block)

        if label in {"lot", "batch", "tracking batch", "cpc no", "certificate no"} and row_value:
            key = "tracking_label_batch" if "lot" in label or "batch" in label else "cpc_cert_no"
            if key == "tracking_label_batch" or CPC.fullmatch(row_value.quote):
                add(key, row_value.quote, row_value)

        for prefix, key in (("issued", "issued_date"), ("expiry", "expiry_date"),
                            ("issue date", "issued_date"), ("expiration date", "expiry_date")):
            if label.startswith(prefix):
                source = row_value or block
                if match := ISO_DATE.search(source.quote):
                    add(key, match[0], source)

        if VOLTAGE.search(quote):
            add("rated_voltage", quote, block)
        if material_type == "ATTACHED_LABEL":
            if re.fullmatch(r"CE(?:\s*/\s*WEEE)?", quote, re.I):
                add("ce_mark", quote, block)
                if "weee" in label or crossed_bin(image, block.bbox):
                    add("weee_mark", "WEEE", block)
            elif re.fullmatch(r"WEEE", quote, re.I):
                add("weee_mark", quote, block)

        if match := INCI.match(quote):
            if match[1]:
                add("ingredients", match[1], block)
            elif (next_block and next_block.is_legible
                  and re.match(r"^[A-Za-z][A-Za-z0-9 (),./+-]*$", next_block.quote)
                  and not next_block.quote.startswith(("SKU-", "LOT "))
                  and not NET.search(next_block.quote) and not DRUG.search(next_block.quote)):
                add("ingredients", next_block.quote, next_block)

    return dict(fields)
