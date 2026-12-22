"use client";

import { useEffect, useState } from "react";
import { o2AssetUrl } from "@/lib/opsApi";
import type { OpsEvidenceItem, OpsSubmission } from "@/types/ops";
import styles from "@/app/ops/ops.module.css";

function resolveImageUrl(pathOrUrl: string, pageIndex: number): string {
  if (!pathOrUrl) return "";
  if (pathOrUrl.startsWith("assets/")) return o2AssetUrl(pathOrUrl);
  if (/\.pdf(?:[?#]|$)/i.test(pathOrUrl)) {
    const base = pathOrUrl.split(/[?#]/, 1)[0];
    return `${base.replace(/\.pdf$/i, "")}_page${pageIndex}.png`;
  }
  return pathOrUrl;
}

export function EvidenceImageBox({
  submission,
  evidenceItems,
  selectedEvidenceId,
  onSelectEvidence,
}: {
  submission?: OpsSubmission;
  evidenceItems: OpsEvidenceItem[];
  selectedEvidenceId: string | null;
  onSelectEvidence: (id: string) => void;
}) {
  const materials = submission?.materials || [];
  const realImageEvidence = evidenceItems.filter((e) => e.evidence_origin !== "manual_scenario_drill");
  const manualDrillEvidence = evidenceItems.filter((e) => e.evidence_origin === "manual_scenario_drill");
  const selectedEv =
    realImageEvidence.find((e) => e.evidence_id === selectedEvidenceId) || realImageEvidence[0];

  const [activeMatIdx, setActiveMatIdx] = useState(0);

  useEffect(() => {
    if (!selectedEv || !materials.length) return;
    const idx = materials.findIndex(
      (m) =>
        (m.material_id && m.material_id === selectedEv.material_id) ||
        (m.file_id && m.file_id === selectedEv.material_id) ||
        (m.relative_path && m.relative_path === selectedEv.relative_path),
    );
    if (idx >= 0) setActiveMatIdx(idx);
  }, [selectedEv, materials]);

  const activeMat = materials[activeMatIdx] || materials[0];
  const rawPath =
    activeMat?.relative_path ||
    activeMat?.file_url ||
    selectedEv?.relative_path ||
    "";
  const pageIdx = selectedEv?.page_index ?? activeMat?.page_index ?? 1;
  const imgUrl = resolveImageUrl(rawPath, pageIdx);

  // Strictly NEVER draw bounding boxes on old original photos for manual_scenario_drill items!
  const visibleEvidence = realImageEvidence.filter((ev) => {
    if (!activeMat) return true;
    const matId = activeMat.material_id || activeMat.file_id;
    if (matId && ev.material_id === matId) return true;
    if (activeMat.relative_path && ev.relative_path === activeMat.relative_path) return true;
    return false;
  });

  const activeBbox = selectedEv?.bbox;

  return (
    <div style={{ display: "grid", gap: 10 }}>
      {materials.length > 1 && (
        <div className="claude-segmented" role="tablist" aria-label="切换原件图片">
          {materials.map((m, idx) => {
            const label =
              m.role === "certificate_pages" || m.material_type === "CERTIFICATE"
                ? `证明文件 ${idx + 1}`
                : m.role === "package_photos"
                ? `包装实拍 ${idx + 1}`
                : m.file_id || `原件 ${idx + 1}`;
            return (
              <button
                key={m.material_id || m.file_id || idx}
                type="button"
                role="tab"
                aria-pressed={activeMatIdx === idx}
                onClick={() => setActiveMatIdx(idx)}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      <div className={styles.imageStage}>
        {imgUrl ? (
          <div className={styles.imageWrap}>
            <img
              src={imgUrl}
              alt={rawPath || "审核原件"}
              className={styles.imageEl}
            />
            {visibleEvidence.map((ev) => {
              const [x1, y1, x2, y2] = ev.bbox || [0, 0, 0, 0];
              if (x2 <= x1 || y2 <= y1) return null;
              const isAct = ev.evidence_id === (selectedEv?.evidence_id ?? null);
              return (
                <button
                  key={ev.evidence_id}
                  type="button"
                  onClick={() => onSelectEvidence(ev.evidence_id)}
                  className={`${styles.bboxRect} ${isAct ? styles.bboxRectActive : ""}`}
                  style={{
                    left: `${x1 * 100}%`,
                    top: `${y1 * 100}%`,
                    width: `${(x2 - x1) * 100}%`,
                    height: `${(y2 - y1) * 100}%`,
                  }}
                  title={`${ev.quote} (置信度 ${ev.confidence.toFixed(2)})`}
                >
                  {isAct && <span className={styles.bboxLabel}>第 {ev.page_index} 页 · {ev.confidence.toFixed(2)}</span>}
                </button>
              );
            })}
          </div>
        ) : (
          <div style={{ padding: 28, textAlign: "center", color: "var(--text-muted)" }}>
            当前记录无对应原图路径（不伪造图片或坐标框）
          </div>
        )}
      </div>

      {selectedEv && activeBbox && (
        <div className={styles.kvTable}>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>已定位原文</span>
            <span className={styles.kvVal}>{selectedEv.quote || "（空值 / 不可读）"}</span>
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>证据编号与位置</span>
            <span className={styles.kvVal}>
              {selectedEv.evidence_id} · 第 {selectedEv.page_index} 页 · 坐标 [
              {activeBbox.map((n) => n.toFixed(2)).join(", ")}]
            </span>
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>置信度 / 归属状态</span>
            <span className={styles.kvVal}>
              {selectedEv.confidence.toFixed(2)}（{selectedEv.confidence >= 0.65 ? "可读" : "低于 0.65 门槛"}）· 归属{" "}
              {selectedEv.binding}
              {selectedEv.face ? ` · ${selectedEv.face}` : ""}
            </span>
          </div>
        </div>
      )}

      {manualDrillEvidence.length > 0 && (
        <div className={`${styles.noticeStrip} ${styles.noticeWarn}`} style={{ display: "grid", gap: 6 }}>
          <strong>手填情景演练输入（非原图 OCR · 未绑定原图坐标 · 不作正式放行依据）</strong>
          {manualDrillEvidence.map((ev) => (
            <div key={ev.evidence_id} style={{ fontSize: 12.5 }}>
              <span className="mono">{ev.evidence_id}</span> · {ev.quote}（归属：{ev.binding} · 仅作规则预演参考）
            </div>
          ))}
        </div>
      )}

      <div className={styles.evidenceList}>
        {realImageEvidence.length === 0 ? (
          <div className={styles.noticeStrip}>
            当前运行无原图 OCR 证据锚点（未支持规则、缺证或仅手填演练时严禁编造原图引文和坐标框）。
          </div>
        ) : (
          realImageEvidence.map((ev) => {
            const isAct = ev.evidence_id === (selectedEv?.evidence_id ?? null);
            return (
              <button
                key={ev.evidence_id}
                type="button"
                className={`${styles.evidenceRow} ${isAct ? styles.evidenceRowActive : ""}`}
                onClick={() => onSelectEvidence(ev.evidence_id)}
              >
                <span className={styles.evidenceQuote}>{ev.quote || "（未识别出有效数值）"}</span>
                <span className={styles.evidenceMeta}>
                  <span>
                    {ev.evidence_id} · 第 {ev.page_index} 页 · {ev.face || ev.role}
                  </span>
                  <span>
                    置信度 {ev.confidence.toFixed(2)} · {ev.binding}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
