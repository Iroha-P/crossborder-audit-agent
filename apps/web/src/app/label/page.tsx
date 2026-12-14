"use client";

import { useEffect, useState } from "react";
import { ChevronRight, FileText, Play, RotateCw, ShieldAlert, ShieldCheck, ShieldX, Tag, Upload } from "lucide-react";
import { ClaudeShell } from "@/components/claude-shell";
import s from "./page.module.css";

const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");

const samples = [
  ["/label-demo.png", "混纺标签"],
  ["/probe-01.png", "纯棉标签"],
  ["/probe-09.png", "比例缺失"],
] as const;

const fibers = { cotton: "棉", silk: "真丝", wool: "羊毛", linen: "亚麻" } as const;

const verdictStyle = {
  PASS: { title: "成分与申报一致", tone: "tone-pass" },
  REJECT: { title: "成分与申报冲突", tone: "tone-reject" },
  UNCERTAIN: { title: "证据不足，转人工复核", tone: "tone-uncertain" },
} as const;

type VerdictKey = keyof typeof verdictStyle;
type Result = {
  verdict: VerdictKey;
  reason: string;
  width: number;
  height: number;
  context: { quote: string }[];
  anchors: { quote: string; confidence: number; bbox: number[] }[];
};

function LabelVerdictIcon({ verdict }: { verdict: VerdictKey }) {
  if (verdict === "PASS") return <ShieldCheck size={19} strokeWidth={2.1} />;
  if (verdict === "REJECT") return <ShieldX size={19} strokeWidth={2.1} />;
  return <ShieldAlert size={19} strokeWidth={2.1} />;
}

export default function LabelPage() {
  const [fiber, setFiber] = useState("cotton");
  const [file, setFile] = useState<File>();
  const [sample, setSample] = useState<string>(samples[0][0]);
  const [src, setSrc] = useState("/label-demo.png");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result>();
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!file) {
      setSrc(sample);
      return;
    }
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file, sample]);

  const clear = () => {
    setResult(undefined);
    setError("");
    setActive(0);
  };

  async function run() {
    clear();
    setBusy(true);
    try {
      const body = file ?? (await (await fetch(sample)).blob());
      const res = await fetch(`${base}/api/v1/audit/label?fiber=${fiber}`, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(20000),
        redirect: "error",
      });
      if (!res.ok) {
        setError([400, 413, 422].includes(res.status) ? "请检查图片格式、大小和分辨率。" : "OCR 暂不可用，请转人工复核。");
        return;
      }
      setResult(await res.json());
    } catch {
      setError("连接失败，请检查核验服务并转人工复核。");
    } finally {
      setBusy(false);
    }
  }

  const toneClass = result ? verdictStyle[result.verdict].tone : "tone-brand";
  const fiberZh = fibers[fiber as keyof typeof fibers] ?? fiber;

  return (
    <ClaudeShell
      active="label"
      topbarLeft={
        <div className="topbar-crumb">
          <strong>单签核验</strong>
          <span className="crumb-sep" aria-hidden="true" />
          <span className="tabular">B001 v2.0</span>
        </div>
      }
      topbarRight={
        <>
          <div className="claude-segmented" role="group" aria-label="合成标签示例">
            {samples.map(([path, name]) => (
              <button
                key={path}
                type="button"
                disabled={busy}
                aria-pressed={!file && sample === path}
                onClick={() => {
                  clear();
                  setFile(undefined);
                  setSample(path);
                  setFiber("cotton");
                }}
              >
                {name}
              </button>
            ))}
          </div>

          <select
            className={s.fiberSelect}
            aria-label="商家单一纤维申报"
            disabled={busy}
            value={fiber}
            onChange={(e) => {
              clear();
              setFiber(e.target.value);
            }}
          >
            {Object.entries(fibers).map(([k, v]) => (
              <option key={k} value={k}>
                申报：100% {v} ({k.toUpperCase()})
              </option>
            ))}
          </select>

          <button type="button" className="claude-btn-clay" disabled={busy} onClick={() => void run()}>
            {busy ? <RotateCw size={13.5} className="spin" /> : <Play size={12.5} />}
            {busy ? "识别核验中…" : "提取文字并核验"}
          </button>
        </>
      }
    >
      <main className="claude-split">
        <div className="claude-stream">
          <header className="case-header">
            <h1>单张英文标签核验</h1>
            <p className="case-subtitle">
              <span>Tesseract 英文 OCR</span>
              <span>·</span>
              <span>B001 v2.0 确定性核查</span>
              <span>·</span>
              <span>不调用大模型</span>
            </p>
          </header>

          <section className="apple-group" aria-label="当前核验条件">
            <div className="apple-kv-row">
              <span className="apple-kv-label">单一纤维申报</span>
              <span className="apple-kv-val is-accent">
                100% {fiberZh} ({fiber.toUpperCase()})
              </span>
            </div>
            <div className="apple-kv-row">
              <span className="apple-kv-label">识别路径</span>
              <span className="apple-kv-val">原始图片字节 · 无预设标注</span>
            </div>
          </section>

          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}

          <div aria-live="polite">
            {result ? (
              <article className="editorial-report">
                <section className={`verdict-hero ${toneClass}`}>
                  <div className="verdict-hero-top">
                    <div className="verdict-hero-left">
                      <span className="verdict-icon-tile" aria-hidden="true">
                        <LabelVerdictIcon verdict={result.verdict} />
                      </span>
                      <div className="verdict-heading-wrap">
                        <div className="verdict-heading-row">
                          <h2>{verdictStyle[result.verdict].title}</h2>
                          <span className={`claude-pill is-code ${toneClass}`}>{result.verdict}</span>
                        </div>
                        <span className="verdict-submeta">
                          {result.width} × {result.height} px · {result.anchors.length} 处原图引文
                        </span>
                      </div>
                    </div>
                  </div>
                  <p className="verdict-prose">{result.reason}</p>
                </section>

                {result.anchors.length > 0 && (
                  <section className="report-section">
                    <div className="report-section-head">
                      <h3>原图定位引文</h3>
                      <span className="report-section-meta">点击同步高亮右侧原图</span>
                    </div>
                    <div className="citation-group" role="list">
                      {result.anchors.map((a, i) => {
                        const isSelected = active === i;
                        return (
                          <button
                            key={i}
                            type="button"
                            className={`citation-row ${toneClass}`}
                            aria-pressed={isSelected}
                            onClick={() => setActive(i)}
                          >
                            <span className="material-icon-badge is-label" aria-hidden="true">
                              <Tag size={15} strokeWidth={1.9} />
                            </span>
                            <span className="citation-content">
                              <span className="citation-quote">{a.quote}</span>
                              <span className="citation-meta">
                                <span>英文标签 OCR</span>
                                <span>·</span>
                                <span>第 1 页</span>
                                <span>·</span>
                                <span>置信度 {(a.confidence * 100).toFixed(1)}%</span>
                              </span>
                            </span>
                            <span className="citation-trail">
                              {isSelected && <span className="citation-active-tag">定位中</span>}
                              <ChevronRight size={15} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {result.context.length > 0 && (
                  <section className="report-section">
                    <div className="report-section-head">
                      <h3>同页上下文线索</h3>
                    </div>
                    <div className={s.contextItems}>
                      {result.context.map((x, idx) => (
                        <span key={idx} className={s.contextLine}>
                          {x.quote}
                        </span>
                      ))}
                    </div>
                  </section>
                )}
              </article>
            ) : (
              <div className="empty-state">
                选择上方示例标签或上传本地授权图片，点击右上角「提取文字并核验」。核验后点击引文条目，即可在右侧原图面板中双向定位高亮。
              </div>
            )}
          </div>

          <p className={s.sectionNote}>
            结果仅针对单张英文标签像素 OCR 核验，不替代整案多材料裁决。
          </p>
        </div>

        <aside className="artifact-sheet" aria-label="标签原件面板">
          <div className="artifact-header">
            <div className="artifact-title-wrap">
              <span className="material-icon-badge is-sm is-label" aria-hidden="true">
                <FileText size={13.5} strokeWidth={1.9} />
              </span>
              <strong>{file ? file.name : "标签原件预览"}</strong>
            </div>
            <span className="artifact-filename tabular">
              {result ? `${result.width} × ${result.height} px` : "PNG / JPEG"}
            </span>
          </div>

          <div className="artifact-canvas">
            <div className={s.imageWrap}>
              <img src={src} alt="正在核验的标签原图" />
              {result?.anchors.map(({ bbox: [x, y, r, b] }, i) => (
                <button
                  key={i}
                  type="button"
                  className={`${s.box} ${toneClass}`}
                  aria-label={`定位证据 ${i + 1}`}
                  aria-pressed={i === active}
                  onClick={() => setActive(i)}
                  style={{
                    left: `${x * 100}%`,
                    top: `${y * 100}%`,
                    width: `${(r - x) * 100}%`,
                    height: `${(b - y) * 100}%`,
                  }}
                />
              ))}
            </div>
          </div>

          <div className={s.uploadBar}>
            <label className={s.dropLabel}>
              <Upload size={13.5} /> {file ? "更换本地标签图片" : "上传本地授权标签"}
              <input
                disabled={busy}
                type="file"
                accept="image/png,image/jpeg"
                onChange={(event) => {
                  clear();
                  const f = event.target.files?.[0];
                  event.target.value = "";
                  if (f && (f.size > 4194304 || !["image/jpeg", "image/png"].includes(f.type))) {
                    setFile(undefined);
                    setError("仅支持 4 MiB 以内的 PNG 或 JPEG，已恢复示例。");
                    return;
                  }
                  setFile(f);
                }}
              />
            </label>
            <span className={s.uploadHint}>仅限授权英文标签 · PNG / JPEG ≤ 4 MiB</span>
          </div>
        </aside>
      </main>
    </ClaudeShell>
  );
}
