import type { EvidenceAnchor, RuleResultCandidate } from "./hooks/stopGateHook.js";
import type { AuditRequestPayload, ExtractedField, MaterialScan, PageScan, ScanResponse, Verdict } from "./types.js";

const PACKAGE = "PACKAGE_IMG";
const LABEL = "ATTACHED_LABEL";
const CERT = "CERTIFICATE";
const NATURAL = "cotton|silk|wool|linen|cashmere|hemp|jute|alpaca|mohair|ramie|flax|bamboo|merino";
const FIBER = NATURAL + "|polyester|spandex|elastane|lycra|nylon|polyamide|viscose|rayon|acrylic|modal|lyocell|acetate|polypropylene|polyurethane|elastomultiester";
const component = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*%\\s*\\b(${FIBER})\\b|\\b(${FIBER})\\b(?:\\s*\\((?:spandex|elastane)\\))?\\s+(\\d+(?:\\.\\d+)?)\\s*%`, "gi");
const pure = new RegExp(`\\b(?:pure\\s+|all\\s+|100\\s*%\\s*)(${NATURAL})\\b`, "gi");
const voltage = /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:V\s*)?[-–—]\s*(\d+(?:\.\d+)?)\s*V\b/i;
const drug = /\b(?:cur(?:e|es|ing)\s+eczema|FDA[\s-]+approved\s+drug)\b/i;
const net = /\d+(?:\.\d+)?\s*mL\b\s*(?:[/,(]\s*)?\d+(?:\.\d+)?\s*fl\.?\s*oz\b\.?/i;
const cpc = /\bCPC-[A-Z0-9]+(?:-[A-Z0-9]+)+\b/i;
const isoDate = /\b\d{4}-\d{2}-\d{2}\b/;

const rules = {
  B001: ["Apparel Fiber Tolerance", "BLOCKER"],
  "R-APP-002": ["Country of Origin & Care Instructions", "MAJOR"],
  "R-KIDS-004": ["Children's Product Certificate & Tracking Label", "BLOCKER"],
  "R-EU-ELEC-01": ["EU Low-Voltage Appliance & Body Rating Plate", "BLOCKER"],
  "R-COSM-005": ["Cosmetics Ingredients & Prohibited Drug Claims", "BLOCKER"],
} as const;
type RuleId = keyof typeof rules;
type MaterialType = EvidenceAnchor["material_type"];

export function applicableRules({ declaration: d }: AuditRequestPayload): RuleId[] {
  const ids: RuleId[] = [];
  if (d.category === "APPAREL" || d.category === "KIDS_TOYS_APPAREL") ids.push("B001", "R-APP-002");
  if (d.category === "KIDS_TOYS_APPAREL" && d.target_market !== "EU" && d.target_audience !== "ADULT") {
    ids.push("R-KIDS-004");
  }
  if (d.category === "SMALL_APPLIANCE" && d.target_market !== "US") ids.push("R-EU-ELEC-01");
  if (d.category === "COSMETICS") ids.push("R-COSM-005");
  return ids;
}

const fieldPatterns: Array<[string, RegExp, number?]> = [
  ["country_of_origin", /(?:\bmade\s+in\s+|\bcountry\s+of\s+origin\s*:\s*)([a-z][a-z .'-]*)/i, 1],
  ["care_instructions", /\b(?:machine wash|hand wash|dry clean|do not wash|wash)\b.*/i],
  ["cpc_cert_no", cpc],
  ["cpc_standard", /16\s*CFR\s*Part\s*161[56]\b|CPSIA\s+Lead\s*(?:&|and)\s*Phthalates/i],
  ["tracking_label_batch", /^(?:tracking\s+)?(?:batch|lot)(?:\s*(?:no\.?|number))?\s*:\s*(\S+)/i, 1],
  ["net_content", net],
  ["drug_claim", drug],
  ["permanent_tracking_label", /\bpermanent tracking label\b/i],
  ["rated_voltage", voltage],
];

export function extractFields(
  page: PageScan,
  type: MaterialType,
  verifyBin: (anchor: EvidenceAnchor) => boolean,
): Record<string, ExtractedField[]> {
  const fields: Record<string, ExtractedField[]> = {};
  const add = (name: string, value: string, anchor: EvidenceAnchor) => {
    (fields[name] ??= []).push({ value: value.trim(), anchor });
  };
  page.blocks.forEach((block, i, blocks) => {
    if (!block.is_legible) return;
    const quote = block.quote;
    const label = quote.toLowerCase().trim().replace(/[.:]+$/, "");
    const next = blocks[i + 1];
    const rowValue = next?.is_legible && Math.abs(next.bbox[1] - block.bbox[1]) < 0.01 &&
      next.bbox[0] > block.bbox[0] ? next : undefined;
    if (composition(quote).size) {
      if (type !== CERT) add("composition", quote, block);
      else if ((blocks[i - 1]?.is_legible && /measured blend|quantitative fiber analysis|test result/i.test(blocks[i - 1].quote)) ||
        /^(?:measured blend|quantitative fiber analysis|test result)\s*:/i.test(quote)) {
        add("measured_composition", quote, block);
      }
    }
    for (const [name, pattern, group = 0] of fieldPatterns) {
      const match = pattern.exec(quote);
      if (match) add(name, name === "rated_voltage" ? quote : match[group], block);
    }
    if (rowValue && /^(?:lot|batch|tracking batch)$/.test(label)) add("tracking_label_batch", rowValue.quote, rowValue);
    if (rowValue && /^(?:cpc no|certificate no)$/.test(label) && cpc.test(rowValue.quote)) {
      add("cpc_cert_no", rowValue.quote, rowValue);
    }
    if (/^(?:issue|expir)/.test(label)) {
      const source = rowValue ?? block;
      const value = source.quote.match(isoDate)?.[0];
      if (value) add(label.startsWith("issue") ? "issued_date" : "expiry_date", value, source);
    }
    if (type === LABEL && /^CE(?:\s*\/\s*WEEE)?$/i.test(quote)) {
      add("ce_mark", quote, block);
      if (/WEEE/i.test(quote) || verifyBin(block)) add("weee_mark", "WEEE", block);
    }
    if (type === LABEL && /^WEEE$/i.test(quote)) add("weee_mark", "WEEE", block);
    const inci = /^(?:INCI(?:\s*\/\s*Ingredients)?|Ingredients)\s*:\s*(.*)$/i.exec(quote);
    if (inci?.[1]) add("ingredients", inci[1], block);
    else if (inci && next?.is_legible && /^[a-z][a-z0-9 (),./+\-]*$/i.test(next.quote) &&
      !/^(?:SKU-|LOT )/i.test(next.quote) && !net.test(next.quote) && !drug.test(next.quote)) {
      add("ingredients", next.quote, next);
    }
  });
  return fields;
}

function canonicalFiber(name: string): string {
  if (name === "elastane" || name === "lycra") return "spandex";
  return name === "flax" ? "linen" : name;
}

export function composition(text: string): Map<string, number> {
  const values = new Map<string, number>();
  for (const [, before, afterFiber, beforeFiber, after] of text.matchAll(component)) {
    const fiber = canonicalFiber((afterFiber ?? beforeFiber).toLowerCase());
    values.set(fiber, (values.get(fiber) ?? 0) + Number(before ?? after));
  }
  const claim = text.matchAll(pure).next().value;
  if (!values.size && claim) values.set(canonicalFiber(claim[1].toLowerCase()), 100);
  return values;
}

function differs(first: Map<string, number>, second: Map<string, number>, tolerance: number): boolean {
  return [...new Set([...first.keys(), ...second.keys()])].some(fiber =>
    Math.abs((first.get(fiber) ?? 0) - (second.get(fiber) ?? 0)) > tolerance + 1e-9);
}

function anchorKey(a: EvidenceAnchor): string {
  return JSON.stringify([a.file_id, a.page, a.bbox, a.quote]);
}
function norm(value: string): string {
  return value.toLowerCase().match(/[\p{L}\p{N}_]+/gu)?.join(" ") ?? "";
}
function coversEU(text: string): boolean {
  const range = voltage.exec(text);
  return Boolean(range && Number(range[1]) <= 220 && Number(range[2]) >= 240 && /\b50\s*[/–—-]\s*60\s*Hz\b/i.test(text));
}
function dateIsValid(value: string): boolean {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

export function aggregateVerdict(results: RuleResultCandidate[]): Verdict {
  if (results.some(rule => rule.verdict === "REJECT")) return "REJECT";
  return results.length && results.every(rule => rule.verdict === "PASS") ? "PASS" : "UNCERTAIN";
}

export function localTolerance(
  req: AuditRequestPayload, scan: ScanResponse, asOfDate: string, blendTolerance = 3,
): RuleResultCandidate[] {
  const attrs = req.declaration.declared_attributes;
  const materials = (type: MaterialType): MaterialScan[] => scan.materials.filter(m => m.material_type === type);
  const fields = (type: MaterialType, name: string) => materials(type).flatMap(m => m.extracted_fields[name] ?? []);
  const complete = (type: MaterialType) => materials(type).length > 0 &&
    materials(type).every(m => m.is_legible && m.pages.every(p => p.blocks.length && p.blocks.every(b => b.is_legible)));
  const evidence = (type?: MaterialType) => {
    const pages = (type ? materials(type) : scan.materials).flatMap(m => m.pages.map(page => ({ material: m, page })));
    const blocks = pages.flatMap(({ page }) => page.blocks);
    const unreadable = blocks.find(b => !b.is_legible);
    if (unreadable) return [unreadable];
    const missing = pages.find(({ page }) => !page.is_legible);
    if (missing) return [{
      file_id: missing.material.file_id, material_type: missing.material.material_type,
      page: missing.page.page, bbox: missing.page.bbox, quote: "", confidence: 0,
    }];
    return blocks.slice(0, 1);
  };
  const result = (id: RuleId, verdict: Verdict, reasoning: string, values: ExtractedField[] = [], focus?: MaterialType): RuleResultCandidate => {
    const anchors = values.length ? values.map(v => v.anchor) : evidence(focus);
    return {
      rule_id: id, rule_version: id === "B001" ? req.rule_version : "v2.0",
      rule_title: rules[id][0], severity: rules[id][1], verdict, reasoning,
      evidence_anchors: [...new Map(anchors.map(a => [anchorKey(a), a])).values()],
    };
  };

  const check: Record<RuleId, () => RuleResultCandidate> = {
    B001: () => {
      const id = "B001";
      const declared = composition(attrs.composition ?? "");
      if (!declared.size) return result(id, "UNCERTAIN", "Declaration has no usable fiber composition.", [], LABEL);
      const observed: ExtractedField[] = [];
      for (const [type, name] of [[PACKAGE, "composition"], [LABEL, "composition"], [CERT, "measured_composition"]] as const) {
        const values = fields(type, name);
        if (!values.length && type === CERT && req.declaration.category === "KIDS_TOYS_APPAREL" &&
          complete(CERT) && fields(CERT, "cpc_cert_no").length && materials(CERT).every(m =>
            m.pages.some(p => p.blocks.some(b => /children's product certificate/i.test(b.quote))))) continue;
        if (!values.length) return result(id, "UNCERTAIN", `${type} has no legible fiber result.`, [], type);
        observed.push(...values);
      }
      const compositions = [declared, ...observed.map(v => composition(v.value))];
      if (compositions.some(c => Math.abs([...c.values()].reduce((a, b) => a + b, 0) - 100) > 1e-9)) {
        return result(id, "REJECT", "A fiber composition does not add up to 100%.", observed);
      }
      if (req.rule_version === "v2.0") {
        const claims = [attrs.composition ?? "", req.declaration.title, ...fields(PACKAGE, "composition").map(f => f.value)];
        for (const claim of claims.flatMap(c => [...c.matchAll(pure)].map(match => match[1].toLowerCase()))) {
          if (compositions.some(c => differs(new Map([[canonicalFiber(claim), 100]]), c, 0))) {
            return result(id, "REJECT", `100% ${claim} claim conflicts with fiber evidence.`, observed);
          }
        }
      }
      const tolerance = req.rule_version === "v1.0" ? 5 : blendTolerance;
      if (compositions.some((a, i) => compositions.slice(i + 1).some(b => differs(a, b, tolerance)))) {
        return result(id, "REJECT", `A fiber component differs by more than ${tolerance} points.`, observed);
      }
      return result(id, "PASS", `Legible compositions reconcile within ${tolerance} points.`, observed);
    },
    "R-APP-002": () => {
      const id = "R-APP-002";
      const origin = fields(LABEL, "country_of_origin");
      const care = fields(LABEL, "care_instructions");
      if (!origin.length || !care.length) {
        return result(id, complete(LABEL) ? "REJECT" : "UNCERTAIN",
          "The sewn label requires legible English origin and wash instructions.", [], LABEL);
      }
      const expectedOrigin = norm(attrs.country_of_origin ?? "").replace(/^(?:made in|country of origin) /, "");
      const expectedCare = norm(attrs.care_instructions ?? "");
      if (expectedOrigin && origin.some(v => norm(v.value) !== expectedOrigin)) {
        return result(id, "REJECT", "Sewn label origin disagrees with the declaration.", origin);
      }
      if (expectedCare && care.some(v => !(` ${norm(v.value)} `).includes(` ${expectedCare} `))) {
        return result(id, "REJECT", "Sewn label wash directions disagree with the declaration.", care);
      }
      return result(id, "PASS", "The sewn label provides origin and compatible wash directions.", [...origin, ...care]);
    },
    "R-KIDS-004": () => {
      const id = "R-KIDS-004";
      const cert = fields(CERT, "cpc_cert_no");
      const issued = fields(CERT, "issued_date");
      const expiry = fields(CERT, "expiry_date");
      const standard = fields(CERT, "cpc_standard");
      const certBatch = fields(CERT, "tracking_label_batch");
      const batch = fields(LABEL, "tracking_label_batch");
      const permanent = fields(LABEL, "permanent_tracking_label");
      if (!batch.length || !permanent.length) return result(id, complete(LABEL) ? "REJECT" : "UNCERTAIN",
        "A permanent label with a legible tracking batch is required.", [], LABEL);
      if (!attrs.cpc_cert_no || !attrs.tracking_label_batch) return result(id, "UNCERTAIN",
        "The declaration omits CPC or tracking identifiers.", [...cert, ...certBatch, ...batch]);
      if ([cert, issued, standard, certBatch].some(group => !group.length)) {
        return result(id, complete(CERT) ? "REJECT" : "UNCERTAIN", "The CPC is missing required identifiers, dates or standard.", [], CERT);
      }
      if (cert.some(v => v.value !== attrs.cpc_cert_no)) return result(id, "REJECT", "CPC number disagrees with the declaration.", cert);
      if ([...certBatch, ...batch].some(v => v.value !== attrs.tracking_label_batch)) {
        return result(id, "REJECT", "Declaration, CPC lot and permanent label batch disagree.", [...certBatch, ...batch]);
      }
      const issue = issued[0].value;
      const anniversary = new Date(issue);
      const month = anniversary.getUTCMonth();
      anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1);
      if (anniversary.getUTCMonth() !== month) anniversary.setUTCDate(0);
      if ([...issued, ...expiry].some(v => !dateIsValid(v.value)) ||
        issued.some(v => v.value !== issue) || expiry.some(v => v.value !== expiry[0].value) ||
        asOfDate < issue || asOfDate > anniversary.toISOString().slice(0, 10) ||
        (expiry.length && asOfDate > expiry[0].value)) {
        return result(id, "REJECT", "CPC dates fail the 12-month validity check.", [...issued, ...expiry]);
      }
      return result(id, "PASS", "CPC number, validity, standard and permanent tracking lot agree.",
        [...cert, ...standard, ...issued, ...expiry, ...certBatch, ...batch, ...permanent]);
    },
    "R-EU-ELEC-01": () => {
      const id = "R-EU-ELEC-01";
      const plate = materials(LABEL);
      if (!plate.length || plate.some(m => !m.is_legible)) {
        return result(id, "UNCERTAIN", "The physical rating plate is missing or unreadable.", [], LABEL);
      }
      const observed: ExtractedField[] = [];
      for (const type of [LABEL, PACKAGE, CERT] as const) {
        const values = fields(type, "rated_voltage");
        if (!values.length) return result(id, complete(type) ? "REJECT" : "UNCERTAIN", `${type} lacks a legible voltage range.`, [], type);
        observed.push(...values);
      }
      const badRating = observed.find(v => !coversEU(v.value));
      if (badRating) return result(id, "REJECT", "Rating does not cover 220–240 V at 50/60 Hz.", [badRating]);
      if (!coversEU(attrs.rated_voltage ?? "")) return result(id, attrs.rated_voltage ? "REJECT" : "UNCERTAIN",
        "Declaration lacks the required EU voltage and frequency coverage.", observed);
      const ce = fields(LABEL, "ce_mark");
      const weee = fields(LABEL, "weee_mark");
      if (!ce.length || !weee.length) return result(id, complete(LABEL) ? "REJECT" : "UNCERTAIN",
        "The physical rating plate requires legible CE and WEEE marks.", fields(LABEL, "rated_voltage"), LABEL);
      return result(id, "PASS", "Voltage and frequency cover EU ratings, with CE and WEEE on the plate.", [...observed, ...ce, ...weee]);
    },
    "R-COSM-005": () => {
      const id = "R-COSM-005";
      const banned = [...fields(PACKAGE, "drug_claim"), ...fields(LABEL, "drug_claim")];
      if (banned.length) return result(id, "REJECT", "A label makes a prohibited drug claim.", banned);
      const ingredients = fields(PACKAGE, "ingredients");
      const content = fields(PACKAGE, "net_content");
      if (!ingredients.length || !content.length) return result(id, complete(PACKAGE) ? "REJECT" : "UNCERTAIN",
        "Packaging requires a full INCI list and dual-unit net content.", [], PACKAGE);
      if (attrs.ingredients && ingredients.some(v => norm(v.value) !== norm(attrs.ingredients))) {
        return result(id, "REJECT", "The packaging INCI list differs from the declaration.", ingredients);
      }
      if (!complete(PACKAGE) || drug.test(attrs.marketing_claim ?? "")) return result(id, "UNCERTAIN",
        "The full set of packaging claims could not be verified.", [], PACKAGE);
      return result(id, "PASS", "Packaging has legible INCI and dual-unit net content.", [...ingredients, ...content]);
    },
  };
  return applicableRules(req).map(id => check[id]());
}
