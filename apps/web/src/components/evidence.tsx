"use client";

import { useCallback, useId, useState } from "react";
import { ChevronLeft, ChevronRight, FileImage, Focus, ScanLine, X } from "lucide-react";
import { getCropUrl, materialPageUrl } from "@/lib/api";
import type { AuditMaterial, EvidenceAnchor, MaterialType, VisualRegion } from "@/types/audit";

export const materialNames: Record<MaterialType, string> = {
  PACKAGE_IMG: "包装图",
  ATTACHED_LABEL: "附着标签",
  CERTIFICATE: "证书",
};

type Bbox = EvidenceAnchor["bbox"];

export interface EvidenceSelection {
  fileId: string;
  page: number;
  anchor?: EvidenceAnchor;
  region?: VisualRegion;
}

function BoundingBox({ bbox }: { bbox: Bbox }) {
  const [x1, y1, x2, y2] = bbox.map((coord) => coord * 1000);
  return (
    <svg className="bbox-overlay" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
      <rect className="bbox-halo" x={x1} y={y1} width={x2 - x1} height={y2 - y1} vectorEffect="non-scaling-stroke" />
      <rect className="bbox-line" x={x1} y={y1} width={x2 - x1} height={y2 - y1} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function LocalCrop({ url, bbox, width, height }: { url: string; bbox: Bbox; width: number; height: number }) {
  const clipId = useId();
  const [x1, y1, x2, y2] = bbox;
  const pad = 0.012;
  const left = Math.max(0, x1 - pad) * width;
  const top = Math.max(0, y1 - pad) * height;
  const right = Math.min(1, x2 + pad) * width;
  const bottom = Math.min(1, y2 + pad) * height;
  return (
    <svg role="img" aria-label="证据坐标局部放大图" viewBox={`${left} ${top} ${right - left} ${bottom - top}`}>
      <defs><clipPath id={clipId}><rect x={left} y={top} width={right - left} height={bottom - top} /></clipPath></defs>
      <image href={url} width={width} height={height} clipPath={`url(#${clipId})`} />
    </svg>
  );
}

function CropPreview({ url, bbox, width, height, region }: { url: string; bbox: Bbox; width: number; height: number; region?: VisualRegion }) {
  const remoteUrl = getCropUrl(region?.crop_url);
  const [failedRemote, setFailedRemote] = useState<string>();
  if (remoteUrl && remoteUrl !== failedRemote) {
    return <img src={remoteUrl} alt="沙箱增强切图" onError={() => setFailedRemote(remoteUrl)} />;
  }
  return width > 0 && height > 0
    ? <LocalCrop url={url} bbox={bbox} width={width} height={height} />
    : <div className="crop-placeholder"><Focus size={19} /> 坐标定位</div>;
}

function PageCanvas({ material, page, anchor, region, onClear }: {
  material: AuditMaterial;
  page: number;
  anchor?: EvidenceAnchor;
  region?: VisualRegion;
  onClear: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const url = materialPageUrl(material, page);
  const bbox = anchor?.bbox ?? region?.bbox;
  const readImage = useCallback((image: HTMLImageElement | null) => {
    if (!image?.complete) return;
    if (image.naturalWidth > 0) {
      setSize({ width: image.naturalWidth, height: image.naturalHeight });
    } else if (image.currentSrc) {
      setFailed(true);
    }
  }, []);
  return (
    <>
      <div className="canvas">
        {failed ? (
          <div className="virtual-sheet" role="img" aria-label={`${material.file_name} 第 ${page} 页，扫描件不可用`}>
            <div><FileImage size={28} /><strong>扫描页不可用</strong><small>第 {page} 页 · {material.file_name}</small></div>
            {bbox && <BoundingBox bbox={bbox} />}
          </div>
        ) : (
          <div className="image-sheet">
            <img
              ref={readImage}
              src={url}
              style={{ visibility: size.width ? "visible" : "hidden" }}
              alt={`${material.file_name} · 第 ${page} 页`}
              onLoad={({ currentTarget }) => readImage(currentTarget)}
              onError={() => setFailed(true)}
            />
            {bbox && size.width > 0 && <BoundingBox bbox={bbox} />}
          </div>
        )}
      </div>
      {bbox && (
        <div className="review" aria-live="polite">
          <div className="review-heading">
            <span><ScanLine size={15} /> 局部放大复核</span>
            <button type="button" className="icon-button" aria-label="关闭局部放大复核" onClick={onClear}><X size={16} /></button>
          </div>
          <CropPreview url={url} bbox={bbox} width={failed ? 0 : size.width} height={size.height} region={region} />
          <div className="review-meta">
            <span>第 {page} 页</span>
            {anchor && <span>置信度 {(anchor.confidence * 100).toFixed(0)}%</span>}
            {region && <span>裁切清晰度 {(region.post_crop_clarity * 100).toFixed(0)}% · {region.is_legible ? "可读" : "不可读"}</span>}
          </div>
          {anchor && <p className="review-quote">{anchor.quote || "该区域无法可靠辨读，待补充清晰材料。"}</p>}
          <p className="coordinates">[{bbox.map((n) => n.toFixed(4)).join(", ")}]</p>
        </div>
      )}
    </>
  );
}

export function EvidencePane({ materials, selection, onSelect }: {
  materials: AuditMaterial[];
  selection: EvidenceSelection;
  onSelect: (selection: EvidenceSelection) => void;
}) {
  const material = materials.find((entry) => entry.file_id === selection.fileId) ?? materials[0];
  const pageCount = material.page_count ?? 1;
  const { page, anchor, region } = selection;
  const selectPage = (nextPage: number) => onSelect({ fileId: material.file_id, page: nextPage });

  return (
    <section className="panel evidence-pane" id="evidence-pane" aria-labelledby="evidence-title">
      <div className="panel-heading">
        <div className="heading-icon"><FileImage size={17} /></div>
        <div><h2 id="evidence-title">材料取证</h2><p>Case Sandbox · 只读挂载</p></div>
        <span className="panel-count">{materials.length} 份材料</span>
      </div>
      <div className="material-tabs" role="group" aria-label="材料">
        {materials.map((entry) => (
          <button type="button" key={entry.file_id} title={entry.file_name}
            aria-pressed={material.file_id === entry.file_id}
            onClick={() => onSelect({ fileId: entry.file_id, page: 1 })}>
            {materialNames[entry.material_type]}
          </button>
        ))}
      </div>
      <div className="page-toolbar">
        <span className="file-name" title={material.file_name}>{material.file_name}</span>
        <div className="pagination" aria-label="扫描页页码">
          {pageCount > 1 && <button type="button" className="icon-button" aria-label="上一页" disabled={page <= 1} onClick={() => selectPage(page - 1)}><ChevronLeft size={16} /></button>}
          <span aria-live="polite">{page} / {pageCount}</span>
          {pageCount > 1 && <button type="button" className="icon-button" aria-label="下一页" disabled={page >= pageCount} onClick={() => selectPage(page + 1)}><ChevronRight size={16} /></button>}
        </div>
      </div>
      <PageCanvas key={`${material.file_id}:${page}`} material={material} page={page} anchor={anchor} region={region} onClear={() => selectPage(page)} />
    </section>
  );
}
