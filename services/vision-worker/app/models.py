from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, model_validator

Score = Annotated[float, Field(ge=0, le=1)]
PageNumber = Annotated[int, Field(ge=1)]
BBox = tuple[Score, Score, Score, Score]
MaterialType = Literal["PACKAGE_IMG", "ATTACHED_LABEL", "CERTIFICATE"]
RuleVersion = Literal["v1.0", "v2.0"]
Verdict = Literal["PASS", "REJECT", "UNCERTAIN"]
RuleID = Literal["B001", "R-APP-002", "R-KIDS-004", "R-EU-ELEC-01", "R-COSM-005"]
LEGIBLE = 0.65


class Material(BaseModel):
    file_id: str
    material_type: MaterialType | None = None
    file_url: str | None = None
    page_count: Annotated[int, Field(ge=1, le=100)] | None = None


class ScanRequest(BaseModel):
    case_id: str
    materials: list[Material] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_materials(self):
        if len({material.file_id for material in self.materials}) != len(self.materials):
            raise ValueError("file_id must be unique within materials")
        return self


class CropRequest(BaseModel):
    case_id: str | None = None
    file_id: str
    file_url: str | None = None
    page: PageNumber = 1
    bbox: BBox
    deglare: bool = True

    @model_validator(mode="after")
    def ordered_bounds(self):
        left, top, right, bottom = self.bbox
        if left >= right or top >= bottom:
            raise ValueError("bbox must have positive width and height")
        return self


class CropResponse(BaseModel):
    file_id: str
    page: PageNumber
    bbox: BBox
    crop_url: str
    upscale_factor: float
    deglare_applied: bool
    post_crop_clarity: Score
    is_legible: bool
    recognized_text: str


class Declaration(BaseModel):
    title: str = ""
    category: Literal["APPAREL", "KIDS_TOYS_APPAREL", "SMALL_APPLIANCE", "COSMETICS"]
    target_market: Literal["US", "EU", "GLOBAL"]
    target_audience: Literal["ADULT", "CHILDREN_UNDER_12", "INFANT_UNDER_3"]
    declared_attributes: dict[str, str]


class EvidenceAnchor(BaseModel):
    file_id: str
    material_type: MaterialType
    page: PageNumber
    bbox: BBox
    quote: str
    confidence: Score


class Block(EvidenceAnchor):
    block_id: str
    clarity_score: Score
    is_legible: bool


class ExtractedField(BaseModel):
    value: str
    anchor: EvidenceAnchor


class PageScan(BaseModel):
    page: PageNumber
    bbox: BBox
    image_url: str | None = None
    clarity_score: Score
    full_image_clarity: Score | None = None
    is_legible: bool
    blocks: list[Block]


class MaterialScan(BaseModel):
    file_id: str
    material_type: MaterialType
    clarity_score: Score
    is_legible: bool
    pages: list[PageScan]
    extracted_fields: dict[str, list[ExtractedField]]


class ScanResponse(BaseModel):
    case_id: str
    materials: list[MaterialScan]


class ToleranceRequest(BaseModel):
    case_id: str
    rule_version: RuleVersion = "v2.0"
    declaration: Declaration
    materials: list[Material] | None = Field(default=None, min_length=1)
    extractions: ScanResponse | None = None
    rule_id: RuleID | None = None
    as_of_date: date | None = None

    @model_validator(mode="after")
    def matching_extractions(self):
        ids = [material.file_id for material in self.materials or []]
        if len(set(ids)) != len(ids):
            raise ValueError("file_id must be unique within materials")
        if self.extractions and self.extractions.case_id != self.case_id:
            raise ValueError("extractions.case_id must match case_id")
        if self.extractions:
            extracted_ids = [material.file_id for material in self.extractions.materials]
            if not extracted_ids or len(set(extracted_ids)) != len(extracted_ids):
                raise ValueError("extractions must contain materials with unique file_id values")
        return self


class RuleResult(BaseModel):
    rule_id: RuleID
    rule_version: RuleVersion
    rule_title: str
    severity: Literal["BLOCKER", "MAJOR"]
    verdict: Verdict
    reasoning: str
    evidence_anchors: list[EvidenceAnchor]


class ToleranceResponse(BaseModel):
    case_id: str
    rule_version: RuleVersion
    overall_verdict: Verdict
    rule_results: list[RuleResult]
