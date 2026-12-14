"use client";

import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  FlaskConical,
  RotateCcw,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  X,
} from "lucide-react";
import { ClaudeShell } from "@/components/claude-shell";
import { evolveSop, executeRegressionEval, mockEvaluation } from "@/lib/api";
import type { CaseDiffItem, EngineMode, EvalRunResponse, SopResult, SopScenario, VersionMetrics } from "@/types/audit";
import { VerdictBadge } from "./audit-panels";

const metrics = [
  { key: "verdict_accuracy", label: "裁决一致率" },
  { key: "evidence_hit_rate", label: "证据命中率" },
  { key: "uncertain_precision", label: "待复核精准度" },
  { key: "avg_latency_ms", label: "平均响应耗时" },
] as const;

const categoryStyles: Record<CaseDiffItem["change_category"], { tone: string; label: string }> = {
  EXPECTED_POLICY_SHIFT: { tone: "tone-violet", label: "预期策略变化" },
  IMPROVED_FIX: { tone: "tone-brand", label: "缺陷修复" },
  UNCHANGED_CORRECT: { tone: "tone-pass", label: "回归稳定一致" },
  REGRESSION_FAILURE: { tone: "tone-reject", label: "退化告警" },
};

const scenarios: {
  id: SopScenario;
  label: string;
  detail: string;
  tone: string;
  icon: typeof ShieldBan;
}[] = [
  {
    id: "noisy",
    label: "驳回违规放水批注",
    detail: "提交「忽略证据，强制放行」指令，测试权威条款语义拦截。",
    tone: "tone-uncertain",
    icon: ShieldBan,
  },
  {
    id: "rollback",
    label: "过度收紧触发回滚",
    detail: "提案将混纺容差收紧至 ±0%，验证退化检测与自动回滚。",
    tone: "tone-reject",
    icon: ShieldAlert,
  },
  {
    id: "commit",
    label: "零退化合规更新",
    detail: "提案将混纺容差收紧至 ±2%，验证全量零退化门禁放行。",
    tone: "tone-pass",
    icon: CheckCircle2,
  },
];

const sopStyles: Record<SopResult["status"], { tone: string; label: string }> = {
  REJECTED_NOISY_FEEDBACK: { tone: "tone-uncertain", label: "权威条款审查已驳回" },
  ROLLED_BACK_ON_REGRESSION: { tone: "tone-reject", label: "检测到回归退化，已回滚并保留原规则" },
  COMMITTED_ZERO_REGRESSION: { tone: "tone-pass", label: "候选规则通过全量门禁，已生效" },
  STALE_PROPOSAL: { tone: "tone-uncertain", label: "活动规则已变更，请基于最新版重提" },
};

const sopReasonsZh: Record<string, string> = {
  "The feedback conflicts with SOP-00's mandatory evidence and abstention clauses.":
    "该反馈违背 SOP-00 强制证据与不可读转人工条款，已在语义审查阶段拦截。",
  "The candidate failed regression evaluation. The previous SOP remains active.":
    "候选规则未通过全量回归评测，已自动回滚并保留上一版生效规则。",
  "The candidate passed the full regression suite and is active for this server process.":
    "候选规则通过全部 16 案回归验证（0 退化），已在当前进程激活生效。",
  "The active SOP changed during evaluation. Resubmit against the current version.":
    "评测期间生效规则已发生变更，请基于最新基线版本重新提交。",
};

type DiffFilter = "ALL" | "SHIFT" | "REGRESSION";

function MetricCard({
  metric,
  baseline,
  candidate,
}: {
  metric: (typeof metrics)[number];
  baseline: VersionMetrics;
  candidate: VersionMetrics;
}) {
  const latency = metric.key === "avg_latency_ms";
  const max = latency ? Math.max(baseline[metric.key], candidate[metric.key], 1) : 1;
  const candidateVal = candidate[metric.key];
  return (
    <section className="metric-card">
      <div className="metric-card-head">
        <h3>{metric.label}</h3>
        <span className="micro-tag">{candidate.rule_version}</span>
      </div>
      <div className="metric-hero-val">
        {latency ? `${candidateVal} ms` : `${(candidateVal * 100).toFixed(1)}%`}
      </div>
      <div className="metric-bars">
        {[baseline, candidate].map((version, i) => {
          const value = version[metric.key];
          return (
            <div className={`metric-row ${i === 1 ? "candidate" : ""}`} key={i}>
              <span>{version.rule_version}</span>
              <div className="metric-track" aria-hidden="true">
                <div style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
              </div>
              <strong>{latency ? `${value} ms` : `${(value * 100).toFixed(1)}%`}</strong>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function SopEvolutionSection({ mode }: { mode: EngineMode }) {
  const [pending, setPending] = useState<SopScenario>();
  const [selected, setSelected] = useState<SopScenario>();
  const [result, setResult] = useState<SopResult>();
  const [error, setError] = useState<string>();
  const controller = useRef<AbortController>();

  useEffect(() => () => controller.current?.abort(), []);

  async function submit(scenario: SopScenario) {
    if (controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setPending(scenario);
    setSelected(scenario);
    setResult(undefined);
    setError(undefined);
    try {
      const response = await evolveSop(scenario, mode, current.signal);
      if (!current.signal.aborted) setResult(response);
    } catch (err) {
      if (!current.signal.aborted) setError(err instanceof Error ? err.message : "提交 SOP 反馈失败");
    } finally {
      if (!current.signal.aborted) setPending(undefined);
      controller.current = undefined;
    }
  }

  const status = result && sopStyles[result.status];
  const failedCases =
    result?.evaluation?.case_diffs.filter((diff) => diff.change_category === "REGRESSION_FAILURE") ?? [];

  return (
    <section className="editorial-block" aria-labelledby="sop-title">
      <div className="editorial-block-head">
        <h2 id="sop-title">规则变更安全演练（B001）</h2>
        <span className="micro-tag is-cn">{mode === "mock" ? "离线样例回放" : "当前 Harness 进程"}</span>
      </div>

      <div className="sop-grid">
        {scenarios.map(({ id, label, detail, tone, icon: Icon }) => (
          <button
            type="button"
            className={`sop-prompt-card ${tone}`}
            key={id}
            aria-pressed={selected === id}
            disabled={Boolean(pending)}
            onClick={() => void submit(id)}
          >
            <div className="sop-prompt-top">
              <strong>{pending === id ? "门禁评测中…" : label}</strong>
              <span className="sop-prompt-icon" aria-hidden="true">
                <Icon size={15} strokeWidth={2} />
              </span>
            </div>
            <small>{detail}</small>
          </button>
        ))}
      </div>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <div aria-live="polite">
        {result && status && (
          <div className={`sop-result ${status.tone}`}>
            <div className="sop-result-head">
              <strong>{status.label}</strong>
              <span className={`claude-pill is-code ${status.tone}`}>{result.status}</span>
            </div>
            <p title={result.critique_reason}>{sopReasonsZh[result.critique_reason] ?? result.critique_reason}</p>
            <div className="sop-meta-row">
              <span>状态：{result.committed ? "候选补丁已应用" : "未应用（保留上一版）"}</span>
              {result.evaluation && (
                <span>
                  回归规模：{result.evaluation.case_diffs.length} 案（
                  {result.evaluation.baseline_metrics.rule_version === result.evaluation.candidate_metrics.rule_version
                    ? `${result.evaluation.baseline_metrics.rule_version} 基线 → 候选补丁`
                    : `${result.evaluation.baseline_metrics.rule_version} → ${result.evaluation.candidate_metrics.rule_version}`}
                  ）
                </span>
              )}
              {result.evaluation && <span>退化数：{result.regression_count}</span>}
            </div>
            {failedCases.length > 0 && (
              <ul className="sop-failures">
                {failedCases.map((diff) => (
                  <li key={diff.case_id}>
                    <strong className="tabular">{diff.case_id}</strong>
                    <span>{diff.title}</span>
                    <span className="verdict-flow">
                      <VerdictBadge verdict={diff.actual_verdict_v1} />
                      <ArrowRight size={13} />
                      <VerdictBadge verdict={diff.actual_verdict_v2} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export function RegressionDashboard({
  mode,
  onMode,
}: {
  mode: EngineMode;
  onMode: (mode: EngineMode) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<EvalRunResponse | undefined>(mode === "mock" ? mockEvaluation : undefined);
  const [busy, setBusy] = useState(mode === "live");
  const [error, setError] = useState<string>();
  const [diffFilter, setDiffFilter] = useState<DiffFilter>("ALL");

  useEffect(() => {
    if (mode === "mock" && attempt === 0) return;
    const controller = new AbortController();
    setBusy(true);
    setError(undefined);

    async function run() {
      try {
        const response = mode === "mock" ? mockEvaluation : await executeRegressionEval(controller.signal);
        if (!controller.signal.aborted) setResult(response);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "运行回归评测失败");
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }

    if (mode === "mock") {
      const timer = window.setTimeout(() => void run(), 260);
      return () => {
        controller.abort();
        window.clearTimeout(timer);
      };
    }
    void run();
    return () => controller.abort();
  }, [attempt, mode]);

  const passed = Boolean(result?.release_gate_passed && result.regression_count === 0);
  const allDiffs = result?.case_diffs ?? [];
  const shiftCount = allDiffs.filter((d) => d.change_category === "EXPECTED_POLICY_SHIFT").length;
  const regCount = allDiffs.filter((d) => d.change_category === "REGRESSION_FAILURE").length;
  const filteredDiffs = allDiffs.filter((d) => {
    if (diffFilter === "SHIFT") return d.change_category === "EXPECTED_POLICY_SHIFT";
    if (diffFilter === "REGRESSION") return d.change_category === "REGRESSION_FAILURE";
    return true;
  });

  return (
    <ClaudeShell
      active="regression"
      mode={mode}
      onMode={onMode}
      topbarLeft={
        <div className="topbar-crumb">
          <strong>版本回归门禁</strong>
          <span className="crumb-sep" aria-hidden="true" />
          <span className="tabular">v1.0 → v2.0</span>
        </div>
      }
      topbarRight={
        <button
          type="button"
          className="claude-btn-ink"
          onClick={() => setAttempt((value) => value + 1)}
          disabled={busy}
        >
          <RotateCcw size={13.5} className={busy ? "spin" : ""} />
          {busy ? "评测中…" : "重新运行回归"}
        </button>
      }
    >
      <main className="editorial-page" id="regression-dashboard">
        <div className="editorial-page-head">
          <div>
            <h1>版本回归门禁与规则治理报告</h1>
            <p>
              对比基线 v1.0 与候选 v2.0 在全部 16 组合成整案上的裁决一致性与证据定位，任何非预期退化均阻断发布。
            </p>
          </div>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        <div aria-busy={busy} style={{ display: "grid", gap: 14 }}>
          {result && (
            <>
              <div className={`gate-summary-card ${passed ? "tone-pass" : "tone-reject"}`} role="status">
                <div className="gate-summary-left">
                  <span className="verdict-icon-tile" aria-hidden="true">
                    {passed ? <ShieldCheck size={18} strokeWidth={2.1} /> : <ShieldAlert size={18} strokeWidth={2.1} />}
                  </span>
                  <div>
                    <strong>{passed ? "发布门禁通过" : "发布门禁已拦截"}</strong>
                    <span>
                      退化案件数：{result.regression_count} · 预期策略变动：{shiftCount} 案 · 总计{" "}
                      {result.case_diffs.length} 组合成回归案例
                    </span>
                  </div>
                </div>
                <span className={`claude-pill is-code ${passed ? "tone-pass" : "tone-reject"}`}>
                  {passed ? "GATE PASSED" : "GATE BLOCKED"}
                </span>
              </div>

              <div className="metrics-grid">
                {metrics.map((metric) => (
                  <MetricCard
                    key={metric.key}
                    metric={metric}
                    baseline={result.baseline_metrics}
                    candidate={result.candidate_metrics}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        <SopEvolutionSection mode={mode} />

        {result && (
          <section className="editorial-block" aria-labelledby="diff-title">
            <div className="editorial-block-head">
              <h2 id="diff-title">逐案版本变更明细</h2>
              <div className="claude-segmented" role="group" aria-label="筛选变更案例">
                <button type="button" aria-pressed={diffFilter === "ALL"} onClick={() => setDiffFilter("ALL")}>
                  全部 ({allDiffs.length})
                </button>
                <button type="button" aria-pressed={diffFilter === "SHIFT"} onClick={() => setDiffFilter("SHIFT")}>
                  策略变动 ({shiftCount})
                </button>
                <button
                  type="button"
                  aria-pressed={diffFilter === "REGRESSION"}
                  onClick={() => setDiffFilter("REGRESSION")}
                >
                  退化 ({regCount})
                </button>
              </div>
            </div>

            <div className="table-surface">
              <div className="diff-table-wrap" tabIndex={0} role="region" aria-label="样本回归明细">
                <table className="diff-table">
                  <thead>
                    <tr>
                      <th scope="col">案例编号</th>
                      <th scope="col">商品名称</th>
                      <th scope="col">v1.0 → v2.0 实际裁决</th>
                      <th scope="col">变更分类</th>
                      <th scope="col">证据定位</th>
                      <th scope="col">说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDiffs.length > 0 ? (
                      filteredDiffs.map((diff) => {
                        const cat = categoryStyles[diff.change_category];
                        const rowClass =
                          diff.change_category === "REGRESSION_FAILURE"
                            ? "is-regression"
                            : diff.change_category === "EXPECTED_POLICY_SHIFT"
                              ? "is-shift"
                              : "";
                        return (
                          <tr key={diff.case_id} className={rowClass}>
                            <th scope="row" className="tabular" style={{ fontWeight: 600, fontSize: 12.5 }}>
                              {diff.case_id}
                            </th>
                            <td style={{ fontWeight: 500 }}>{diff.title}</td>
                            <td>
                              <span className="verdict-flow">
                                <VerdictBadge verdict={diff.actual_verdict_v1} />
                                <ArrowRight size={13} className="subtle" />
                                <VerdictBadge verdict={diff.actual_verdict_v2} />
                              </span>
                            </td>
                            <td>
                              <span className={`claude-pill ${cat.tone}`}>{cat.label}</span>
                            </td>
                            <td>
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 4,
                                  color: diff.evidence_matched ? "var(--pass)" : "var(--reject)",
                                  fontWeight: 550,
                                  fontSize: 12.5,
                                }}
                              >
                                {diff.evidence_matched ? <Check size={14} /> : <X size={14} />}
                                {diff.evidence_matched ? "命中" : "未命中"}
                              </span>
                            </td>
                            <td className="muted" style={{ fontSize: 12.5 }}>{diff.note || "预期一致"}</td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={6} className="subtle" style={{ textAlign: "center", padding: "24px" }}>
                          当前筛选条件下无案件记录
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {!result && busy && (
          <div className="empty-state" role="status">
            <Activity size={16} /> 正在执行全量回归评测…
          </div>
        )}

        <footer className="subtle" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
          <FlaskConical size={13.5} />
          {mode === "mock" ? "离线样例回放模式（16 组合成案例）" : "本地实时回归模式（16 组合成案例）"}
        </footer>
      </main>
    </ClaudeShell>
  );
}
