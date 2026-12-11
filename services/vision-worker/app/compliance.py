from datetime import date
from decimal import Decimal
from itertools import combinations
import re

from .extraction import COMPONENT, DRUG, FREQUENCY, NATURAL, PURE, VOLTAGE
from .models import (
    EvidenceAnchor, ExtractedField, MaterialScan, MaterialType, RuleID, RuleResult,
    ToleranceRequest, ToleranceResponse, Verdict,
)

RULES = {
    "B001": ("Apparel Fiber Tolerance", "BLOCKER"),
    "R-APP-002": ("Country of Origin & Care Instructions", "MAJOR"),
    "R-KIDS-004": ("Children’s Product Certificate & Tracking Label", "BLOCKER"),
    "R-EU-ELEC-01": ("EU Low-Voltage Appliance & Body Rating Plate", "BLOCKER"),
    "R-COSM-005": ("Cosmetics Ingredients & Prohibited Drug Claims", "BLOCKER"),
}
PACKAGE = "PACKAGE_IMG"
LABEL = "ATTACHED_LABEL"
CERT = "CERTIFICATE"


def normalized(value: str) -> str:
    return " ".join(re.findall(r"\w+", value.casefold()))


def composition(text: str) -> dict[str, Decimal]:
    fibers: dict[str, Decimal] = {}
    matches = list(COMPONENT.finditer(text))
    if not matches:
        pure = PURE.search(text)
        return {pure[1].lower(): Decimal(100)} if pure else {}
    for match in matches:
        fiber = (match["fiber_before"] or match["fiber_after"]).lower()
        fiber = {"elastane": "spandex", "lycra": "spandex", "flax": "linen"}.get(fiber, fiber)
        amount = Decimal(match["before"] or match["after"])
        fibers[fiber] = fibers.get(fiber, Decimal(0)) + amount
    return fibers


def beyond(first: dict, second: dict, limit: int) -> bool:
    return any(abs(first.get(fiber, 0) - second.get(fiber, 0)) > limit
               for fiber in first.keys() | second.keys())


def twelve_months(issued: date) -> date:
    try:
        return issued.replace(year=issued.year + 1)
    except ValueError:  # February 29
        return issued.replace(year=issued.year + 1, day=28)


class Evaluation:
    def __init__(self, request: ToleranceRequest, materials: list[MaterialScan]):
        self.request = request
        self.declaration = request.declaration
        self.attributes = self.declaration.declared_attributes
        self.materials = materials

    def fields(self, material_type: MaterialType, field: str) -> list[ExtractedField]:
        return [value for material in self.materials if material.material_type == material_type
                for value in material.extracted_fields.get(field, [])]

    def complete(self, material_type: MaterialType) -> bool:
        matching = [material for material in self.materials if material.material_type == material_type]
        return bool(matching) and all(
            material.is_legible and all(page.blocks and all(block.is_legible for block in page.blocks)
                                       for page in material.pages)
            for material in matching
        )

    def fallback(self, material_type: MaterialType | None = None) -> list[EvidenceAnchor]:
        matching = [material for material in self.materials if material.material_type == material_type]
        for material in matching or self.materials:
            for page in material.pages:
                unreadable = next((block for block in page.blocks if not block.is_legible), None)
                if unreadable:
                    return [unreadable]
                if not page.is_legible:
                    return [EvidenceAnchor(file_id=material.file_id, material_type=material.material_type,
                                           page=page.page, bbox=page.bbox, quote="", confidence=0)]
        for material in matching or self.materials:
            for page in material.pages:
                if page.blocks:
                    return [page.blocks[0]]
        return []

    def result(self, rule: RuleID, verdict: Verdict, reason: str,
               fields: list[ExtractedField] | None = None,
               focus: MaterialType | None = None) -> RuleResult:
        anchors = [field.anchor for field in fields or []]
        title, severity = RULES[rule]
        return RuleResult(
            rule_id=rule, rule_title=title, severity=severity, verdict=verdict,
            rule_version=self.request.rule_version if rule == "B001" else "v2.0",
            reasoning=reason,
            evidence_anchors=deduplicate(anchors or self.fallback(focus)),
        )

    def fiber(self) -> RuleResult:
        rule = "B001"
        declared_text = self.attributes.get("composition", "")
        declared = composition(declared_text)
        if not declared:
            return self.result(rule, "UNCERTAIN", "Declaration has no usable fiber composition.", focus=LABEL)

        observed = []
        for material_type, field in ((PACKAGE, "composition"), (LABEL, "composition"),
                                     (CERT, "measured_composition")):
            values = self.fields(material_type, field)
            # A CPC is an attestation of children's-product requirements. A CPC-only
            # submission can still cross-check its hangtag and sewn composition.
            if (material_type == CERT and not values and self.declaration.category == "KIDS_TOYS_APPAREL"
                    and self.complete(CERT) and self.fields(CERT, "cpc_cert_no")
                    and all(any("children's product certificate" in block.quote.casefold()
                                for page in material.pages for block in page.blocks)
                            for material in self.materials if material.material_type == CERT)):
                continue
            if not values:
                return self.result(rule, "UNCERTAIN", f"{material_type} has no legible fiber result.",
                                   focus=material_type)
            observed.extend(values)

        measured = [composition(field.value) for field in observed]
        if any(sum(value.values()) != 100 for value in [declared, *measured]):
            return self.result(rule, "REJECT", "A fiber composition does not add up to 100%.", observed)

        # Title and hangtag can make a pure-fiber claim independently of composition.
        package_claims = self.fields(PACKAGE, "composition")
        pure_fibers = {
            match[1].lower() for text in (declared_text, self.declaration.title,
                                         *(field.value for field in package_claims))
            for match in PURE.finditer(text) if match[1].lower() in NATURAL
        }
        if self.request.rule_version == "v2.0" and pure_fibers:
            for natural in pure_fibers:
                pure = {natural: Decimal(100)}
                if any(beyond(pure, value, 0) for value in [declared, *measured]):
                    return self.result(rule, "REJECT", f"100% {natural} claim conflicts with fiber evidence.",
                                       observed)

        limit = 5 if self.request.rule_version == "v1.0" else 3
        if any(beyond(first, second, limit) for first, second in combinations([declared, *measured], 2)):
            return self.result(rule, "REJECT", f"A fiber component differs by more than {limit} points.",
                               observed)
        return self.result(rule, "PASS", f"Legible fiber compositions reconcile within {limit} points.",
                           observed)

    def apparel_label(self) -> RuleResult:
        rule = "R-APP-002"
        origin = self.fields(LABEL, "country_of_origin")
        care = self.fields(LABEL, "care_instructions")
        if not origin or not care:
            verdict = "REJECT" if self.complete(LABEL) else "UNCERTAIN"
            return self.result(rule, verdict, "The sewn label must show English origin and wash instructions.",
                               (origin + care) if verdict == "REJECT" else None, focus=LABEL)
        expected_origin = re.sub(r"^(?:made in|country of origin)\s+", "",
                                 normalized(self.attributes.get("country_of_origin", "")))
        expected_care = normalized(self.attributes.get("care_instructions", ""))
        if expected_origin and any(normalized(field.value) != expected_origin for field in origin):
            return self.result(rule, "REJECT", "Sewn label origin disagrees with the declaration.", origin)
        if expected_care and any(
            not re.search(rf"\b{re.escape(expected_care)}\b", normalized(field.value)) for field in care
        ):
            return self.result(rule, "REJECT", "Sewn label care directions disagree with the declaration.", care)
        return self.result(rule, "PASS", "The sewn label provides origin and compatible care directions.",
                           origin + care)

    def children(self) -> RuleResult:
        rule = "R-KIDS-004"
        cert = self.fields(CERT, "cpc_cert_no")
        issued = self.fields(CERT, "issued_date")
        expiry = self.fields(CERT, "expiry_date")
        standard = self.fields(CERT, "cpc_standard")
        cert_batch = self.fields(CERT, "tracking_label_batch")
        label_batch = self.fields(LABEL, "tracking_label_batch")
        permanent = self.fields(LABEL, "permanent_tracking_label")
        expected_cert = self.attributes.get("cpc_cert_no")
        expected_batch = self.attributes.get("tracking_label_batch")
        if not label_batch:
            verdict = "REJECT" if self.complete(LABEL) else "UNCERTAIN"
            return self.result(rule, verdict, "A permanent label with a legible tracking batch is required.",
                               focus=LABEL)
        if not expected_cert or not expected_batch:
            return self.result(rule, "UNCERTAIN", "The declaration omits CPC or tracking identifiers.",
                               cert + cert_batch + label_batch)
        if not permanent:
            verdict = "REJECT" if self.complete(LABEL) else "UNCERTAIN"
            return self.result(rule, verdict, "The tracking label is missing its permanent-label identification.",
                               label_batch, focus=LABEL)
        if not all((cert, issued, standard, cert_batch)):
            verdict = "REJECT" if self.complete(CERT) else "UNCERTAIN"
            return self.result(rule, verdict, "CPC number, issue date, applicable standard and lot are required.",
                               (cert + issued + standard + cert_batch) if verdict == "REJECT" else None,
                               focus=CERT)
        if any(field.value != expected_cert for field in cert):
            return self.result(rule, "REJECT", "CPC number disagrees with the declaration.", cert)
        if any(field.value != expected_batch for field in cert_batch + label_batch):
            return self.result(rule, "REJECT", "Declaration, CPC lot and permanent label batch disagree.",
                               cert_batch + label_batch)
        today = self.request.as_of_date or date.today()
        try:
            issue_dates = {date.fromisoformat(field.value) for field in issued}
            expiry_dates = {date.fromisoformat(field.value) for field in expiry}
            first_issue = min(issue_dates)
            last_valid = min({twelve_months(first_issue), *expiry_dates})
        except ValueError:
            return self.result(rule, "REJECT", "The CPC has invalid calendar dates.", issued + expiry)
        if len(issue_dates) != 1 or len(expiry_dates) > 1 or not first_issue <= today <= last_valid:
            return self.result(rule, "REJECT", "CPC dates fail the 12-month validity check.", issued + expiry)
        return self.result(rule, "PASS", "CPC number, validity, standard and permanent tracking lot agree.",
                           cert + standard + issued + expiry + cert_batch + label_batch + permanent)

    def electrical(self) -> RuleResult:
        rule = "R-EU-ELEC-01"
        rating = self.fields(LABEL, "rated_voltage")
        plate = [material for material in self.materials if material.material_type == LABEL]
        if not plate or any(not material.is_legible for material in plate):
            return self.result(rule, "UNCERTAIN", "The physical rating plate is missing or unreadable.", focus=LABEL)
        package = self.fields(PACKAGE, "rated_voltage")
        certificate = self.fields(CERT, "rated_voltage")
        ce, weee = self.fields(LABEL, "ce_mark"), self.fields(LABEL, "weee_mark")
        declared = self.attributes.get("rated_voltage", "")
        for material_type, values in ((LABEL, rating), (PACKAGE, package), (CERT, certificate)):
            if not values:
                verdict = "REJECT" if self.complete(material_type) else "UNCERTAIN"
                return self.result(rule, verdict, f"{material_type} lacks a legible voltage range.",
                                   focus=material_type)
        observed = rating + package + certificate
        for field in observed:
            if not covers_eu(field.value):
                return self.result(rule, "REJECT", "Rating does not cover 220–240 V at 50/60 Hz.", [field])
        if not covers_eu(declared):
            verdict = "REJECT" if declared else "UNCERTAIN"
            return self.result(rule, verdict, "Declaration lacks the required EU voltage and frequency coverage.",
                               observed)
        if not ce or not weee:
            verdict = "REJECT" if self.complete(LABEL) else "UNCERTAIN"
            return self.result(rule, verdict, "The physical rating plate requires legible CE and WEEE marks.",
                               rating + ce)
        return self.result(rule, "PASS", "Voltage and frequency cover EU ratings, with CE and WEEE on the plate.",
                           observed + ce + weee)

    def cosmetics(self) -> RuleResult:
        rule = "R-COSM-005"
        banned = self.fields(PACKAGE, "drug_claim") + self.fields(LABEL, "drug_claim")
        if banned:
            return self.result(rule, "REJECT", "A label makes a prohibited drug claim.", banned)
        ingredients = self.fields(PACKAGE, "ingredients")
        net = self.fields(PACKAGE, "net_content")
        if not ingredients or not net:
            verdict = "REJECT" if self.complete(PACKAGE) else "UNCERTAIN"
            return self.result(rule, verdict, "Packaging requires a full INCI list and dual-unit net content.",
                               (ingredients + net) if verdict == "REJECT" else None, focus=PACKAGE)
        expected = self.attributes.get("ingredients", "")
        if expected and any(normalized(value.value) != normalized(expected) for value in ingredients):
            return self.result(rule, "REJECT", "The packaging INCI list differs from the declaration.", ingredients)
        if not self.complete(PACKAGE) or DRUG.search(self.attributes.get("marketing_claim", "")):
            return self.result(rule, "UNCERTAIN", "The full set of packaging claims could not be verified.",
                               focus=PACKAGE)
        return self.result(rule, "PASS", "Packaging has legible INCI and dual-unit net content.",
                           ingredients + net)

    def run(self) -> ToleranceResponse:
        category = self.declaration.category
        market = self.declaration.target_market
        operators = {}
        if category in {"APPAREL", "KIDS_TOYS_APPAREL"}:
            operators.update({"B001": self.fiber, "R-APP-002": self.apparel_label})
        if (category == "KIDS_TOYS_APPAREL" and market in {"US", "GLOBAL"}
                and self.declaration.target_audience in {"CHILDREN_UNDER_12", "INFANT_UNDER_3"}):
            operators["R-KIDS-004"] = self.children
        if category == "SMALL_APPLIANCE" and market in {"EU", "GLOBAL"}:
            operators["R-EU-ELEC-01"] = self.electrical
        if category == "COSMETICS":
            operators["R-COSM-005"] = self.cosmetics
        if rule := self.request.rule_id:
            results = [operators[rule]()] if rule in operators else []
        else:
            results = [operator() for operator in operators.values()]
        verdicts = {result.verdict for result in results}
        overall = "REJECT" if "REJECT" in verdicts else "UNCERTAIN" if "UNCERTAIN" in verdicts or not results else "PASS"
        return ToleranceResponse(case_id=self.request.case_id, rule_version=self.request.rule_version,
                                 overall_verdict=overall, rule_results=results)


def covers_eu(text: str) -> bool:
    match = VOLTAGE.search(text)
    return bool(match and Decimal(match[1]) <= 220 and Decimal(match[2]) >= 240 and FREQUENCY.search(text))


def deduplicate(anchors: list[EvidenceAnchor]) -> list[EvidenceAnchor]:
    return list({(anchor.file_id, anchor.page, anchor.bbox, anchor.quote): anchor for anchor in anchors}.values())
