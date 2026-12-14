"use client";

import { useCallback, useId, useState, type CSSProperties } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Focus,
  Package,
  ScanSearch,
  Tag,
  X,
} from "lucide-react";
import { getCropUrl, materialPageUrl } from "@/lib/api";
import type { AuditMaterial, EvidenceAnchor, MaterialType, Verdict, VisualRegion } from "@/types/audit";

export const materialNames: Record<MaterialType, string> = {
  PACKAGE_IMG: "包装图",
  ATTACHED_LABEL: "附着标签",
  CERTIFICATE: "检测报告与证书",
};

export function MaterialIconBadge({
  type,
  size = 15,
  compact = false,
}: {
  type: MaterialType;
  size?: number;
  compact?: boolean;
}) {
  const cls = compact ? "material-icon-badge is-sm" : "material-icon-badge";
  if (type === "PACKAGE_IMG") {
    return (
      <span className={`${cls} is-package`} aria-hidden="true">
        <Package size={size} strokeWidth={1.9} />
      </span>
    );
  }
  if (type === "ATTACHED_LABEL") {
    return (
      <span className={`${cls} is-label`} aria-hidden="true">
        <Tag size={size} strokeWidth={1.9} />
      </span>
    );
  }
  return (
    <span className={`${cls} is-cert`} aria-hidden="true">
      <FileCheck2 size={size} strokeWidth={1.9} />
    </span>
  );
}

type Bbox = EvidenceAnchor["bbox"];

export interface EvidenceSelection {
  fileId: string;
  page: number;
  anchor?: EvidenceAnchor;
  region?: VisualRegion;
  verdict?: Verdict;
  ruleId?: string;
}

const bboxPalette: Record<Verdict | "DEFAULT", { stroke: string; dot: string; fill: string; toneClass: string }> = {
  REJECT: { stroke: "#ff3b30", dot: "#ff453a", fill: "rgba(255, 59, 48, 0.10)", toneClass: "tone-reject" },
  UNCERTAIN: { stroke: "#ff9500", dot: "#ff9f0a", fill: "rgba(255, 149, 0, 0.12)", toneClass: "tone-uncertain" },
  PASS: { stroke: "#34c759", dot: "#30d158", fill: "rgba(52, 199, 89, 0.10)", toneClass: "tone-pass" },
  DEFAULT: { stroke: "#007aff", dot: "#0a84ff", fill: "rgba(0, 122, 255, 0.10)", toneClass: "tone-brand" },
};

function BoundingBox({
  bbox,
  verdict,
  spotlight,
  ruleId,
  score,
}: {
  bbox: Bbox;
  verdict?: Verdict;
  spotlight: boolean;
  ruleId?: string;
  score?: number;
}) {
  const maskId = useId();
  const [x1, y1, x2, y2] = bbox;
  const palette = bboxPalette[verdict ?? "DEFAULT"];
  const style = { "--bbox-stroke": palette.stroke, "--bbox-fill": palette.fill } as CSSProperties;
  const placeAbove = y1 > 0.82;
  const anchorRight = x2 > 0.56;
  const tagStyle: CSSProperties = {
    ...(placeAbove ? { bottom: `calc(${(1 - y1) * 100}% + 8px)` } : { top: `calc(${y2 * 100}% + 8px)` }),
    ...(anchorRight ? { right: `${Math.max(0, (1 - x2) * 100)}%` } : { left: `${Math.max(0, x1 * 100)}%` }),
  };

  return (
    <>
      <svg className="bbox-svg" style={style} viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        {spotlight && (
          <>
            <defs>
              <mask id={maskId}>
                <rect x="0" y="0" width="1000" height="1000" fill="#ffffff" />
                <rect
                  x={x1 * 1000}
                  y={y1 * 1000}
                  width={(x2 - x1) * 1000}
                  height={(y2 - y1) * 1000}
                  rx="10"
                  fill="#000000"
                />
              </mask>
            </defs>
            <rect x="0" y="0" width="1000" height="1000" fill="rgba(15, 23, 42, 0.18)" mask={`url(#${maskId})`} />
          </>
        )}
        <rect
          className="bbox-halo"
          x={x1 * 1000}
          y={y1 * 1000}
          width={(x2 - x1) * 1000}
          height={(y2 - y1) * 1000}
          rx="6"
          vectorEffect="non-scaling-stroke"
        />
        <rect
          className="bbox-rect"
          x={x1 * 1000}
          y={y1 * 1000}
          width={(x2 - x1) * 1000}
          height={(y2 - y1) * 1000}
          rx="6"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {(ruleId || score !== undefined) && (
        <span className="bbox-tag" style={tagStyle}>
          <span className="bbox-tag-dot" style={{ background: palette.dot }} aria-hidden="true" />
          <span>{ruleId || "证据定位"}</span>
          {score !== undefined && <span className="bbox-tag-score">{Math.round(score * 100)}%</span>}
        </span>
      )}
    </>
  );
}

function LocalCrop({ url, bbox, width, height }: { url: string; bbox: Bbox; width: number; height: number }) {
  const clipId = useId();
  const [x1, y1, x2, y2] = bbox;
  const padX = 0.01;
  const padY = 0.008;
  const left = Math.max(0, x1 - padX) * width;
  const top = Math.max(0, y1 - padY) * height;
  const right = Math.min(1, x2 + padX) * width;
  const bottom = Math.min(1, y2 + padY) * height;
  return (
    <svg
      role="img"
      aria-label="证据坐标局部放大图"
      viewBox={`${left} ${top} ${right - left} ${bottom - top}`}
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={left} y={top} width={right - left} height={bottom - top} />
        </clipPath>
      </defs>
      <image href={url} width={width} height={height} clipPath={`url(#${clipId})`} />
    </svg>
  );
}

function CropPreview({
  url,
  bbox,
  width,
  height,
  region,
}: {
  url: string;
  bbox: Bbox;
  width: number;
  height: number;
  region?: VisualRegion;
}) {
  const remoteUrl = getCropUrl(region?.crop_url);
  const [failedRemote, setFailedRemote] = useState<string>();
  if (remoteUrl && remoteUrl !== failedRemote) {
    return <img src={remoteUrl} alt="沙箱增强切图" onError={() => setFailedRemote(remoteUrl)} />;
  }
  return width > 0 && height > 0 ? (
    <LocalCrop url={url} bbox={bbox} width={width} height={height} />
  ) : (
    <span className="subtle" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
      <Focus size={14} /> 坐标定位
    </span>
  );
}

function ArtifactCanvas({
  material,
  page,
  anchor,
  region,
  verdict,
  ruleId,
  spotlight,
  onClear,
}: {
  material: AuditMaterial;
  page: number;
  anchor?: EvidenceAnchor;
  region?: VisualRegion;
  verdict?: Verdict;
  ruleId?: string;
  spotlight: boolean;
  onClear: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const url = materialPageUrl(material, page);
  const bbox = anchor?.bbox ?? region?.bbox;
  const palette = bboxPalette[verdict ?? "DEFAULT"];
  const score = anchor ? anchor.confidence : region?.post_crop_clarity;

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
      <div className={`artifact-canvas ${bbox ? "has-zoom" : ""}`}>
        {failed ? (
          <div className="virtual-sheet" role="img" aria-label={`${material.file_name} 第 ${page} 页，扫描件不可用`}>
            <div>
              <FileText size={24} />
              <strong>扫描页不可用</strong>
              <span className="subtle">
                第 {page} 页 · {material.file_name}
              </span>
            </div>
            {bbox && <BoundingBox bbox={bbox} verdict={verdict} spotlight={false} ruleId={ruleId} score={score} />}
          </div>
        ) : (
          <div className="sheet-frame">
            <img
              ref={readImage}
              src={url}
              style={{ visibility: size.width ? "visible" : "hidden" }}
              alt={`${material.file_name} · 第 ${page} 页`}
              onLoad={({ currentTarget }) => readImage(currentTarget)}
              onError={() => setFailed(true)}
            />
            {bbox && size.width > 0 && (
              <BoundingBox bbox={bbox} verdict={verdict} spotlight={spotlight} ruleId={ruleId} score={score} />
            )}
          </div>
        )}
      </div>

      {bbox && (
        <div className={`artifact-zoom-bar ${palette.toneClass}`} aria-live="polite">
          <div className="zoom-head">
            <span className="zoom-label">
              <ScanSearch size={14} strokeWidth={2} />
              <span>{region ? "沙箱局部增强检视" : "局部放大检视"}</span>
              <span className="zoom-mag-pill">2.5×</span>
            </span>
            <div className="zoom-foot">
              <span>第 {page} 页</span>
              {score !== undefined && (
                <span className="conf-meter">
                  <span>{anchor ? "置信度" : "清晰度"}</span>
                  <span className="conf-track" aria-hidden="true">
                    <i style={{ width: `${Math.min(100, Math.max(4, score * 100))}%` }} />
                  </span>
                  <span>{Math.round(score * 100)}%</span>
                </span>
              )}
              <button type="button" className="apple-close-btn" aria-label="关闭局部放大" onClick={onClear}>
                <X size={12} strokeWidth={2.3} />
              </button>
            </div>
          </div>

          <div className="zoom-lens-stage">
            <CropPreview url={url} bbox={bbox} width={failed ? 0 : size.width} height={size.height} region={region} />
          </div>

          <div className="zoom-meta-row">
            <p className="zoom-quote" title={anchor?.quote || undefined}>
              {anchor
                ? anchor.quote || "该区域无法可靠辨读，待补充清晰材料。"
                : `裁切复核 · ${region?.is_legible ? "局部可读" : "仍不可读，建议转人工"}`}
            </p>
            <details className="coord-details">
              <summary>归一化坐标</summary>
              <div className="coord-raw">[{bbox.map((n) => n.toFixed(4)).join(", ")}]</div>
            </details>
          </div>
        </div>
      )}
    </>
  );
}

export function EvidencePane({
  materials,
  selection,
  onSelect,
  anchorCount,
  anchorIndex,
  onStepAnchor,
}: {
  materials: AuditMaterial[];
  selection: EvidenceSelection;
  onSelect: (selection: EvidenceSelection) => void;
  anchorCount?: number;
  anchorIndex?: number;
  onStepAnchor?: (offset: number) => void;
}) {
  const [spotlight, setSpotlight] = useState(true);
  const material = materials.find((entry) => entry.file_id === selection.fileId) ?? materials[0];
  const pageCount = material.page_count ?? 1;
  const { page, anchor, region, verdict, ruleId } = selection;
  const selectPage = (nextPage: number) => onSelect({ fileId: material.file_id, page: nextPage });

  return (
    <aside className="artifact-sheet" id="evidence-pane" aria-labelledby="artifact-title">
      <div className="artifact-header">
        <div className="artifact-title-wrap">
          <MaterialIconBadge type={material.material_type} size={13.5} compact />
          <strong id="artifact-title">{materialNames[material.material_type]}</strong>
          <span className="artifact-filename" title={material.file_name}>
            {material.file_name}
          </span>
        </div>

        <div className="artifact-actions">
          {anchorCount && anchorCount > 0 && onStepAnchor && (
            <div className="page-pager" role="group" aria-label="切换引用证据">
              <button type="button" className="ghost-icon-btn" aria-label="上一条证据" onClick={() => onStepAnchor(-1)}>
                <ArrowLeft size={14} />
              </button>
              <span aria-live="polite">
                {anchorIndex !== undefined && anchorIndex >= 0 ? anchorIndex + 1 : "–"} / {anchorCount}
              </span>
              <button type="button" className="ghost-icon-btn" aria-label="下一条证据" onClick={() => onStepAnchor(1)}>
                <ArrowRight size={14} />
              </button>
            </div>
          )}

          <button
            type="button"
            className="claude-btn-ghost"
            aria-pressed={spotlight}
            onClick={() => setSpotlight((v) => !v)}
            title="切换框外聚光遮罩"
          >
            {spotlight ? <Eye size={13.5} /> : <EyeOff size={13.5} />}
            聚光
          </button>
        </div>
      </div>

      <div className="artifact-subbar">
        <div className="claude-segmented" role="group" aria-label="切换原件材料">
          {materials.map((entry) => (
            <button
              type="button"
              key={entry.file_id}
              title={entry.file_name}
              aria-pressed={material.file_id === entry.file_id}
              onClick={() => onSelect({ fileId: entry.file_id, page: 1 })}
            >
              {materialNames[entry.material_type]}
              {(entry.page_count ?? 1) > 1 ? ` · ${entry.page_count}页` : ""}
            </button>
          ))}
        </div>

        <div className="page-pager" aria-label="原件页码">
          {pageCount > 1 && (
            <button
              type="button"
              className="ghost-icon-btn"
              aria-label="上一页"
              disabled={page <= 1}
              onClick={() => selectPage(page - 1)}
            >
              <ChevronLeft size={15} />
            </button>
          )}
          <span aria-live="polite">
            第 {page} / {pageCount} 页
          </span>
          {pageCount > 1 && (
            <button
              type="button"
              className="ghost-icon-btn"
              aria-label="下一页"
              disabled={page >= pageCount}
              onClick={() => selectPage(page + 1)}
            >
              <ChevronRight size={15} />
            </button>
          )}
        </div>
      </div>

      <ArtifactCanvas
        key={`${material.file_id}:${page}`}
        material={material}
        page={page}
        anchor={anchor}
        region={region}
        verdict={verdict}
        ruleId={ruleId}
        spotlight={spotlight}
        onClear={() => selectPage(page)}
      />
    </aside>
  );
}
