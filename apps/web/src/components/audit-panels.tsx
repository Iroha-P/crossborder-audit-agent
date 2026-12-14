import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Crop,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { AgentTraceStep, AuditResponse, EvidenceAnchor, Verdict, VisualRegion } from "@/types/audit";
import { MaterialIconBadge, materialNames } from "./evidence";

const labels: Record<string, string> = {
  "Apparel Fiber Tolerance": "服装纤维成分与容差",
  "Country of Origin & Care Instructions": "原产地与洗护说明",
  "EU Low-Voltage Appliance & Body Rating Plate": "欧盟电器额定参数与铭牌",
  "Children's Product Certificate & Tracking Label": "儿童产品证书与追溯标签",
  "Cosmetics Ingredients & Prohibited Drug Claims": "化妆品成分与禁用宣称",
  "100% cotton claim conflicts with fiber evidence.": "申报为纯棉，但随附材料显示含有其他纤维成分，不符合当前版本纯棉申报要求。",
  "100% silk claim conflicts with fiber evidence.": "申报为纯真丝，但材料显示含有其他纤维成分，与纯真丝申报冲突。",
  "The sewn label provides origin and compatible wash directions.": "缝制标签已清晰标明原产地，且洗护说明与商家申报一致。",
  "Legible fiber compositions reconcile within 5 points.": "可辨认的各项纤维成分比例与申报差异均在 5 个百分点以内。",
  "Legible fiber compositions reconcile within 3 points.": "可辨认的各项纤维成分比例与申报差异均在 3 个百分点以内。",
  "The sewn label provides origin and compatible care directions.": "缝制标签的原产地及护理说明与申报完全相符。",
  "Legible compositions reconcile within 5 points.": "可辨认的成分比例差异均落在 5 个百分点容差范围内。",
  "Legible compositions reconcile within 3 points.": "可辨认的成分比例差异均落在 3 个百分点容差范围内。",
  "A fiber component differs by more than 5 points.": "检出某项纤维比例与申报差异超过 5 个百分点容差上限。",
  "A fiber component differs by more than 3 points.": "检出某项纤维比例与申报差异超过 3 个百分点容差上限。",
  "ATTACHED_LABEL has no legible fiber result.": "附着标签上的成分文字模糊或被遮挡，无法可靠辨读，已按规则转人工复核。",
};

const actionStyles: Record<AgentTraceStep["action_type"], { label: string; toneClass: string }> = {
  RULE_GREP: { label: "检索适用规则", toneClass: "tone-brand" },
  OCR_SCAN: { label: "读取材料原文与版面", toneClass: "tone-info" },
  VISUAL_CROP_ZOOM: { label: "局部裁切放大复核", toneClass: "tone-uncertain" },
  SANDBOX_CHECK: { label: "确定性算子核验", toneClass: "tone-info" },
  COMPACTION_HOOK: { label: "核查视觉上下文复用", toneClass: "tone-violet" },
  STOP_GATE_HOOK: { label: "结案门禁校验", toneClass: "tone-pass" },
};

export const verdictMeta: Record<Verdict, { label: string; shortLabel: string; toneClass: string }> = {
  PASS: { label: "审核通过", shortLabel: "通过", toneClass: "tone-pass" },
  REJECT: { label: "驳回申报", shortLabel: "驳回", toneClass: "tone-reject" },
  UNCERTAIN: { label: "待人工复核", shortLabel: "待复核", toneClass: "tone-uncertain" },
};

const severityText: Record<"BLOCKER" | "MAJOR" | "ADVISORY", string> = {
  BLOCKER: "阻断项",
  MAJOR: "主要项",
  ADVISORY: "提示项",
};

function VerdictShieldIcon({ verdict }: { verdict: Verdict }) {
  if (verdict === "PASS") return <ShieldCheck size={19} strokeWidth={2.1} />;
  if (verdict === "REJECT") return <ShieldX size={19} strokeWidth={2.1} />;
  return <ShieldAlert size={19} strokeWidth={2.1} />;
}

function RuleStatusIcon({ verdict }: { verdict: Verdict }) {
  if (verdict === "PASS") return <CheckCircle2 size={15} strokeWidth={2.1} />;
  if (verdict === "REJECT") return <XCircle size={15} strokeWidth={2.1} />;
  return <AlertCircle size={15} strokeWidth={2.1} />;
}

function composeEditorialLead(result: AuditResponse): string {
  const rejected = result.rule_results.filter((r) => r.verdict === "REJECT");
  const uncertain = result.rule_results.filter((r) => r.verdict === "UNCERTAIN");
  const total = result.rule_results.length;
  if (result.overall_verdict === "REJECT") {
    const ids = rejected.map((r) => r.rule_id).join("、");
    return `按规则版本 ${result.rule_version} 完成 ${total} 项合规核查，其中 ${ids} 存在明确证据冲突。建议驳回本次上架申报，并对照右侧原件引文通知商家更正或补充证明。`;
  }
  if (result.overall_verdict === "UNCERTAIN") {
    const ids = uncertain.map((r) => r.rule_id).join("、");
    return `按规则版本 ${result.rule_version} 核查了 ${total} 项规则，但 ${ids} 关键区域的文字清晰度或材料完整度不足，系统已停止自动放行，请由审核员查看右侧原件并决定是否发起补拍。`;
  }
  return `按规则版本 ${result.rule_version} 完成全部 ${total} 项核查，申报信息与包装、标签及随附材料中的可读原文一致，未发现阻断性合规冲突。`;
}

export function VerdictBadge({
  verdict,
  zh = false,
}: {
  verdict: Verdict;
  zh?: boolean;
}) {
  const meta = verdictMeta[verdict];
  return (
    <span className={`claude-pill ${meta.toneClass} ${zh ? "" : "is-code"}`}>
      {zh ? meta.shortLabel : verdict}
    </span>
  );
}

export function VersionPair({ current, other }: { current: AuditResponse; other: AuditResponse }) {
  const pair = current.rule_version === "v1.0" ? [current, other] : [other, current];
  const changed = new Set(
    pair.flatMap((run, i) =>
      run.rule_results
        .filter((rule) => pair[1 - i].rule_results.find((r) => r.rule_id === rule.rule_id)?.verdict !== rule.verdict)
        .map((rule) => rule.rule_id),
    ),
  );
  const [v1, v2] = pair;
  const shifted = v1.overall_verdict !== v2.overall_verdict;

  return (
    <section className="editorial-diff" aria-label="同案规则版本对比">
      <div className="editorial-diff-col">
        <div className="editorial-diff-head">
          <strong>{v1.rule_version}</strong>
          <VerdictBadge verdict={v1.overall_verdict} />
        </div>
        {v1.rule_results
          .filter((rule) => !changed.size || changed.has(rule.rule_id))
          .map((rule) => (
            <div className="editorial-diff-text" key={rule.rule_id}>
              <b>{rule.rule_id}</b>
              {labels[rule.reasoning] ?? rule.reasoning}
            </div>
          ))}
      </div>

      <div className="editorial-diff-sep" aria-hidden="true">
        <ArrowRight size={14} />
      </div>

      <div className={`editorial-diff-col ${shifted ? "is-shift" : ""}`}>
        <div className="editorial-diff-head">
          <strong>{v2.rule_version}</strong>
          <VerdictBadge verdict={v2.overall_verdict} />
        </div>
        {v2.rule_results
          .filter((rule) => !changed.size || changed.has(rule.rule_id))
          .map((rule) => (
            <div className="editorial-diff-text" key={rule.rule_id}>
              <b>{rule.rule_id}</b>
              {labels[rule.reasoning] ?? rule.reasoning}
            </div>
          ))}
      </div>
    </section>
  );
}

export function ThinkingBlock({
  steps,
  latency,
  busy,
  replay,
  onInspect,
}: {
  steps: AgentTraceStep[];
  latency?: number;
  busy: boolean;
  replay: boolean;
  onInspect: (region: VisualRegion) => void;
}) {
  const hasAlertOrCrop = steps.some((s) => s.status === "VETO_RETRY" || Boolean(s.visual_region));

  if (!steps.length && !busy) return null;

  return (
    <details className="thinking-block" open={hasAlertOrCrop} aria-busy={busy}>
      <summary className="thinking-summary">
        <span className="thinking-summary-left">
          <ChevronRight size={14} className="thinking-chevron" />
          <span className="thinking-spark" aria-hidden="true">
            <Sparkles size={12} strokeWidth={2.2} />
          </span>
          <span>
            {busy
              ? "正在审阅材料与适用规则…"
              : `核验轨迹 · ${steps.length} 步（${replay ? "样例回放" : "实时执行"}）`}
          </span>
        </span>
        {latency !== undefined && <span className="thinking-right-meta">{latency} ms</span>}
      </summary>

      <div className="thinking-body">
        {steps.length > 0 ? (
          <ol className="thinking-steps">
            {steps.map((step) => {
              const style = actionStyles[step.action_type];
              const veto = step.status === "VETO_RETRY";
              const warn = step.status === "WARNING";
              const toneClass = veto ? "tone-reject" : warn ? "tone-uncertain" : style.toneClass;
              const summary =
                step.action_type === "COMPACTION_HOOK" && step.status === "SUCCESS"
                  ? "已检查历史切图复用条件。"
                  : step.summary;

              return (
                <li key={step.step_order} className={`thinking-step ${toneClass}`}>
                  <span className="thinking-dot" aria-hidden="true" />
                  <div>
                    <div className="thinking-step-head">
                      <span>
                        <strong>{style.label}</strong>
                        {veto && (
                          <span className="claude-pill tone-reject" style={{ marginLeft: 8 }}>
                            门禁拦截重试
                          </span>
                        )}
                      </span>
                      <span className="subtle tabular">{step.latency_ms} ms</span>
                    </div>
                    <p className="thinking-step-desc">{summary}</p>
                    {step.visual_region && (
                      <button type="button" className="inline-link-btn" onClick={() => onInspect(step.visual_region!)}>
                        <Crop size={12} /> 在右侧原件中定位裁切区域 <ArrowUpRight size={12} />
                      </button>
                    )}
                    <div className="thinking-step-meta">
                      {step.agent_name} · {step.tool_or_kb_name ?? step.action_type}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="thinking-step-desc">等待执行轨迹返回…</p>
        )}
      </div>
    </details>
  );
}

export function EditorialReport({
  result,
  busy,
  selected,
  onLocate,
}: {
  result?: AuditResponse;
  busy: boolean;
  selected?: EvidenceAnchor;
  onLocate: (anchor: EvidenceAnchor, verdict: Verdict, ruleId: string) => void;
}) {
  if (!result) {
    return (
      <div className="empty-state" role="status">
        {busy ? "正在生成结构化审单报告并执行 StopGateHook 结案核验…" : "暂无审单报告"}
      </div>
    );
  }

  const meta = verdictMeta[result.overall_verdict];
  const anchorTotal = result.rule_results.reduce((acc, r) => acc + r.evidence_anchors.length, 0);

  return (
    <article className="editorial-report" aria-label="审单结论报告">
      <section className={`verdict-hero ${meta.toneClass}`}>
        <div className="verdict-hero-top">
          <div className="verdict-hero-left">
            <span className="verdict-icon-tile" aria-hidden="true">
              <VerdictShieldIcon verdict={result.overall_verdict} />
            </span>
            <div className="verdict-heading-wrap">
              <div className="verdict-heading-row">
                <h2>{meta.label}</h2>
                <VerdictBadge verdict={result.overall_verdict} />
              </div>
              <span className="verdict-submeta">
                规则 {result.rule_version} · {result.rule_results.length} 项规则 · {anchorTotal} 处原件引文
              </span>
            </div>
          </div>
        </div>
        <p className="verdict-prose">{composeEditorialLead(result)}</p>
      </section>

      {result.rule_results.map((rule) => {
        const ruleTone = verdictMeta[rule.verdict].toneClass;
        return (
          <section key={rule.rule_id} className={`report-section ${ruleTone}`}>
            <div className="report-section-head">
              <div className="report-section-title">
                <RuleStatusIcon verdict={rule.verdict} />
                <h3 title={rule.rule_title}>{labels[rule.rule_title] ?? rule.rule_title}</h3>
              </div>
              <div className="report-section-meta">
                <span>
                  {rule.rule_id} · {severityText[rule.severity]}
                </span>
                <VerdictBadge verdict={rule.verdict} zh />
              </div>
            </div>

            <p className="report-prose" title={rule.reasoning}>
              {labels[rule.reasoning] ?? rule.reasoning}
            </p>

            {rule.remediation_suggestion && (
              <blockquote className="report-blockquote">
                整改与补件建议：{rule.remediation_suggestion}
              </blockquote>
            )}

            {rule.evidence_anchors.length > 0 && (
              <div className="citation-group" role="list" aria-label="规则引文证据">
                {rule.evidence_anchors.map((anchor, i) => {
                  const isSelected = selected === anchor;
                  return (
                    <button
                      type="button"
                      className={`citation-row ${ruleTone}`}
                      key={`${anchor.file_id}:${anchor.page}:${i}`}
                      aria-pressed={isSelected}
                      onClick={() => onLocate(anchor, rule.verdict, rule.rule_id)}
                    >
                      <MaterialIconBadge type={anchor.material_type} />
                      <span className="citation-content">
                        <span className="citation-quote">
                          {anchor.quote || "定位待补件区域（点击在右侧原件中查看）"}
                        </span>
                        <span className="citation-meta">
                          <span>{materialNames[anchor.material_type]}</span>
                          <span>·</span>
                          <span>第 {anchor.page} 页</span>
                          {anchor.confidence !== undefined && (
                            <>
                              <span>·</span>
                              <span>置信度 {Math.round(anchor.confidence * 100)}%</span>
                            </>
                          )}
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
            )}
          </section>
        );
      })}

      <details className="report-footnote">
        <summary>运行元数据与执行来源</summary>
        <p>
          {result.execution_source} · {result.audit_run_id} · 总耗时 {result.total_latency_ms} ms
        </p>
      </details>
    </article>
  );
}
