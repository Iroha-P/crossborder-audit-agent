import { randomUUID } from "node:crypto";
import type { EvidenceAnchor, RuleResultCandidate } from "./hooks/stopGateHook.js";
import { validAnchor, validBBox } from "./hooks/stopGateHook.js";
import { cropPng, hasCrossedBin } from "./localImage.js";
import { applicableRules, extractFields, localTolerance } from "./localChecks.js";
import { CaseSandbox, sampleDirectory } from "./sandbox.js";
import { FULL_IMAGE } from "./types.js";
import type { AuditMaterial, AuditRequestPayload, BBox, CropResult, MaterialScan, PageScan, ScanResponse, TextBlock } from "./types.js";

export const DEMO_AS_OF_DATE = "2026-12-11";
const SCAN_TIMEOUT = 4_000;

export interface Sidecar {
  case_id: string;
  materials: Array<AuditMaterial & {
    pages: Array<Omit<PageScan, "blocks"> & {
      image_file: string;
      blocks: Array<Omit<TextBlock, "file_id" | "material_type" | "clarity_score"> & { clarity_score?: number }>;
    }>;
  }>;
}

export function readSidecar(sandbox: CaseSandbox): Sidecar | undefined {
  return sandbox.readEvidenceJson<Sidecar>("sidecar_meta.json");
}

const overlap = (a: BBox, b: BBox) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const contains = (a: BBox, b: BBox) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];

function sampleFile(req: AuditRequestPayload, material: AuditMaterial): string | undefined {
  const prefix = `/samples/${sampleDirectory(req.case_id)}/`;
  let filePath: string;
  try {
    filePath = decodeURIComponent(new URL(material.file_url, "http://localhost").pathname);
  } catch {
    return undefined;
  }
  const name = filePath.slice(prefix.length);
  return filePath.startsWith(prefix) && /^[^/\\]+$/.test(name) && name === material.file_name ? name : undefined;
}

type PageSource = Exclude<ReturnType<typeof readSidecar>, undefined>["materials"][number]["pages"][number];

export class VisionTools {
  readonly sidecar: Sidecar | undefined;
  private online = false;
  private readonly base: string;

  constructor(
    private readonly request: AuditRequestPayload,
    private readonly sandbox: CaseSandbox,
    base = process.env.VISION_WORKER_URL || "http://127.0.0.1:8001",
  ) {
    this.base = base.replace(/\/+$/, "");
    this.sidecar = readSidecar(sandbox);
    for (const material of request.materials) {
      const known = this.sidecar?.materials.find(m => m.file_id === material.file_id);
      if (known && (known.material_type !== material.material_type || known.file_name !== sampleFile(request, material))) {
        throw new Error(`Material ${material.file_id} does not identify its case evidence file`);
      }
    }
  }

  async scan(): Promise<{ scan: ScanResponse; source: "vision-worker" | "sidecar" }> {
    try {
      const scan = await this.post<ScanResponse>("scan-blocks", {
        case_id: this.request.case_id, materials: this.request.materials,
      });
      if (scan.case_id !== this.request.case_id || !Array.isArray(scan.materials) ||
        scan.materials.length !== this.request.materials.length || this.request.materials.some(material =>
          !scan.materials.some(m => m.file_id === material.file_id && m.material_type === material.material_type &&
            Array.isArray(m.pages) && m.pages.every(p => Array.isArray(p.blocks))))) {
        throw new Error("Invalid vision scan");
      }
      this.online = true;
      return { scan, source: "vision-worker" };
    } catch {
      return {
        source: "sidecar",
        scan: { case_id: this.request.case_id, materials: this.request.materials.map(m => this.scanSidecar(m)) },
      };
    }
  }

  async crop(scan: ScanResponse, fileId: string, page: number, bbox: BBox, deglare: boolean): Promise<CropResult> {
    const material = this.request.materials.find(m => m.file_id === fileId);
    const scannedPage = scan.materials.find(m => m.file_id === fileId)?.pages.find(p => p.page === page);
    if (!material || !scannedPage || !validBBox(bbox)) throw new Error("Unknown material/page or invalid crop bbox");
    if (this.online) {
      try {
        const result = await this.post<Omit<CropResult, "image" | "source">>("crop-region", {
          case_id: this.request.case_id, file_id: fileId, file_url: material.file_url, page, bbox, deglare,
        });
        if (result.file_id !== fileId || result.page !== page || !validBBox(result.bbox) ||
          !sameBox(result.bbox, bbox) || result.post_crop_clarity < 0 || result.post_crop_clarity > 1 ||
          typeof result.post_crop_clarity !== "number" || typeof result.is_legible !== "boolean" ||
          typeof result.recognized_text !== "string" || !/^\/crops\/[\w.-]+\.png$/.test(result.crop_url ?? "")) {
          throw new Error("Invalid vision crop");
        }
        const url = new URL(result.crop_url!, this.base);
        const crop: CropResult = { ...result, crop_url: url.href, source: "vision-worker" };
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(SCAN_TIMEOUT), redirect: "error" });
          if (response.ok) {
            crop.image = Buffer.from(await response.arrayBuffer());
            this.sandbox.writeScratch(`crop-${randomUUID()}.png`, crop.image);
          }
        } catch {
          // Keep the worker URL and structured result if the image download failed.
        }
        return crop;
      } catch {
        // The local scan and crop use only the mounted evidence for this case.
      }
    }
    const touched = scannedPage.blocks.filter(block => overlap(bbox, block.bbox));
    const score = touched.length ? Math.min(...touched.map(b => b.clarity_score)) : scannedPage.clarity_score;
    const legible = score >= 0.65 && touched.every(b => b.is_legible);
    const result: CropResult = {
      file_id: fileId, page, bbox, post_crop_clarity: score,
      is_legible: legible, recognized_text: touched.filter(b => b.is_legible && contains(bbox, b.bbox)).map(b => b.quote).join("\n"),
      source: "sidecar",
    };
    const file = this.imageFile(material, page);
    if (file?.toLowerCase().endsWith(".png")) {
      try {
        result.image = cropPng(file, bbox, deglare);
        this.sandbox.writeScratch(`crop-${randomUUID()}.png`, result.image);
        result.source = "local-crop";
      } catch {
        // Preserve sidecar evidence if the original image cannot be decoded.
      }
    }
    return result;
  }

  async tolerance(scan: ScanResponse, blendTolerance: number, forceLocal: boolean): Promise<{
    results: RuleResultCandidate[]; source: "vision-worker" | "local";
  }> {
    const asOfDate = this.sidecar ? DEMO_AS_OF_DATE : new Date().toISOString().slice(0, 10);
    if (this.online && !forceLocal) {
      try {
        const result = await this.post<Pick<AuditRequestPayload, "case_id" | "rule_version"> & {
          rule_results: RuleResultCandidate[];
        }>("check-tolerance", {
          ...this.request, extractions: scan, as_of_date: asOfDate,
        });
        const expected = applicableRules(this.request);
        if (result.case_id !== this.request.case_id || result.rule_version !== this.request.rule_version ||
          !Array.isArray(result.rule_results) || result.rule_results.length !== expected.length ||
          !expected.every(id => result.rule_results.some(rule => rule?.rule_id === id &&
            rule.rule_version === (id === "B001" ? this.request.rule_version : "v2.0") &&
            Array.isArray(rule.evidence_anchors) && rule.evidence_anchors.every(validAnchor)))) {
          throw new Error("Invalid vision tolerance result");
        }
        return { results: result.rule_results, source: "vision-worker" };
      } catch {
        // Use the current extraction with the deterministic local operators.
      }
    }
    return { results: localTolerance(this.request, scan, asOfDate, blendTolerance), source: "local" };
  }

  private imageFile(material: AuditMaterial, page: number, source?: PageSource): string | undefined {
    const known = source ?? this.sidecar?.materials.find(m => m.file_id === material.file_id)?.pages.find(p => p.page === page);
    const name = known?.image_file ?? (page === 1 ? sampleFile(this.request, material) : undefined);
    if (!name || !/\.(?:png|jpe?g|webp)$/i.test(name)) return undefined;
    try {
      return this.sandbox.evidenceFile(name);
    } catch {
      return undefined;
    }
  }

  private scanSidecar(material: AuditMaterial): MaterialScan {
    const reference = this.sidecar?.materials.find(m => m.file_id === material.file_id);
    const total = Math.max(material.page_count ?? 1, reference?.page_count ?? 1, ...(reference?.pages.map(p => p.page) ?? []));
    const fields: MaterialScan["extracted_fields"] = {};
    const pages = Array.from({ length: total }, (_, index): PageScan => {
      const page = index + 1;
      const source = reference?.pages.find(p => p.page === page);
      const file = this.imageFile(material, page, source);
      if (!source || !file) return { page, bbox: source?.bbox ?? FULL_IMAGE, clarity_score: 0, is_legible: false, blocks: [] };
      const blocks = source.blocks.map((block): TextBlock => {
        const clarity = block.clarity_score ?? block.confidence;
        const legible = block.is_legible && clarity >= 0.65;
        return {
          ...block, file_id: material.file_id, material_type: material.material_type,
          quote: legible ? block.quote : "", confidence: legible ? Math.min(clarity, block.confidence) : 0,
          clarity_score: clarity, is_legible: legible,
        };
      });
      const scan = { page, bbox: source.bbox, clarity_score: source.clarity_score, is_legible: source.is_legible, blocks };
      const extracted = extractFields(scan, material.material_type, anchor => {
        try { return file.toLowerCase().endsWith(".png") && hasCrossedBin(file, anchor.bbox); }
        catch { return false; }
      });
      for (const [key, values] of Object.entries(extracted)) (fields[key] ??= []).push(...values);
      return scan;
    });
    return {
      file_id: material.file_id, material_type: material.material_type, pages,
      clarity_score: Math.min(...pages.map(p => p.clarity_score)), is_legible: pages.every(p => p.is_legible),
      extracted_fields: fields,
    };
  }

  private async post<T>(tool: string, body: object): Promise<T> {
    const response = await fetch(`${this.base}/api/v1/vision/${tool}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(SCAN_TIMEOUT), redirect: "error",
    });
    if (!response.ok) throw new Error(`Vision worker ${tool} returned ${response.status}`);
    return await response.json() as T;
  }
}

export function sameBox(a: BBox, b: BBox): boolean {
  return a.every((value, index) => Math.abs(value - b[index]) <= 1e-6);
}

export function knownAnchor(scan: ScanResponse, anchor: EvidenceAnchor): boolean {
  const material = scan.materials.find(m => m.file_id === anchor.file_id && m.material_type === anchor.material_type);
  const page = material?.pages.find(p => p.page === anchor.page);
  if (!page) return false;
  if (page.blocks.some(b => sameBox(b.bbox, anchor.bbox) && b.quote.trim() === anchor.quote.trim() &&
    anchor.confidence <= b.confidence + 1e-6)) return true;
  return !page.is_legible && !anchor.quote && anchor.confidence === 0 && sameBox(page.bbox, anchor.bbox);
}

export function focusUnreadableAnchor(scan: ScanResponse, anchor: EvidenceAnchor): EvidenceAnchor {
  if (anchor.quote || anchor.confidence !== 0) return anchor;
  const page = scan.materials.find(m => m.file_id === anchor.file_id)?.pages.find(p => p.page === anchor.page);
  if (!page || page.is_legible || contains(page.bbox, anchor.bbox)) return anchor;
  // Report the unreadable target on the page when the first failed OCR block
  // was outside that target (for example, decoration above the rating plate).
  return page.blocks.find(block => !block.is_legible && contains(page.bbox, block.bbox)) ??
    { ...anchor, bbox: page.bbox };
}
