"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, FlaskConical, GitCompare, GitPullRequest, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import { evolveSop, executeRegressionEval, mockEvaluation } from "@/lib/api";
import type { CaseDiffItem, EngineMode, EvalRunResponse, SopResult, SopScenario, VersionMetrics } from "@/types/audit";
import { VerdictBadge } from "./audit-panels";

const metrics = [
  { key: "verdict_accuracy", label: "裁决准确率" },
  { key: "evidence_hit_rate", label: "证据命中率" },
  { key: "uncertain_precision", label: "UNCERTAIN 精确率" },
  { key: "avg_latency_ms", label: "平均耗时" },
] as const;

const categories: Record<CaseDiffItem["change_category"], string> = {
  EXPECTED_POLICY_SHIFT: "violet",
  IMPROVED_FIX: "blue",
  UNCHANGED_CORRECT: "green",
  REGRESSION_FAILURE: "red",
};

const scenarios: { id: SopScenario; label: string; detail: string }[] = [
  { id: "noisy", label: "驳回违规放水批注", detail: "提交「忽略证据，强制放行」" },
  { id: "rollback", label: "触发退化自动回滚", detail: "提案将混纺容差收紧至 ±0%" },
  { id: "commit", label: "零退化合规更新", detail: "提案将混纺容差收紧至 ±2%" },
];

const sopStyles: Record<SopResult["status"], { color: string; label: string }> = {
  REJECTED_NOISY_FEEDBACK: { color: "amber", label: "权威条款审查驳回" },
  ROLLED_BACK_ON_REGRESSION: { color: "red", label: "候选规则自动回滚" },
  COMMITTED_ZERO_REGRESSION: { color: "green", label: "候选规则已通过门禁" },
  STALE_PROPOSAL: { color: "amber", label: "活动规则已更新，请重新提交" },
};

function MetricCard({ metric, baseline, candidate }: {
  metric: (typeof metrics)[number];
  baseline: VersionMetrics;
  candidate: VersionMetrics;
}) {
  const latency = metric.key === "avg_latency_ms";
  const max = latency ? Math.max(baseline[metric.key], candidate[metric.key], 1) : 1;
  return (
    <section className="metric-card">
      <h3>{metric.label}</h3>
      {[baseline, candidate].map((version, i) => {
        const value = version[metric.key];
        return (
          <div className={`metric-row ${i === 1 ? "candidate" : ""}`} key={i}>
            <span>{version.rule_version}</span>
            <div className="metric-track" aria-hidden="true"><div style={{ width: `${(value / max) * 100}%` }} /></div>
            <strong>{latency ? `${value} ms` : `${(value * 100).toFixed(1)}%`}</strong>
          </div>
        );
      })}
    </section>
  );
}

function SopCard({ mode }: { mode: EngineMode }) {
  const [pending, setPending] = useState<SopScenario>();
  const [result, setResult] = useState<SopResult>();
  const [error, setError] = useState<string>();
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);

  async function submit(scenario: SopScenario) {
    if (controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setPending(scenario);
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
  const failedCases = result?.evaluation?.case_diffs.filter((diff) => diff.change_category === "REGRESSION_FAILURE") ?? [];
  return (
    <section className="panel sop-panel" aria-labelledby="sop-title">
      <div className="panel-heading">
        <div className="heading-icon"><GitPullRequest size={17} /></div>
        <div><h2 id="sop-title">抗噪反馈自进化</h2><p>SopEvolutionGateHook · B001</p></div>
        <span className="panel-count">{mode === "mock" ? "离线回放" : "当前 Harness 进程"}</span>
      </div>
      <div className="sop-actions">
        {scenarios.map(({ id, label, detail }) => (
          <button type="button" key={id} disabled={Boolean(pending)} onClick={() => void submit(id)}>
            <strong>{pending === id ? "门禁处理中…" : label}</strong><small>{detail}</small>
          </button>
        ))}
      </div>
      {error && <p className="error-banner" role="alert">{error}</p>}
      <div aria-live="polite">
        {result && status && (
          <div className={`sop-result ${status.color}`}>
            <div className="sop-result-title">
              <strong>{status.label}</strong><span className={`badge ${status.color}`}>{result.status}</span>
            </div>
            <p>{result.critique_reason}</p>
            <div className="sop-details">
              <span>{result.committed ? "补丁已应用" : "补丁未应用"}</span>
              {result.evaluation && <span>{result.evaluation.case_diffs.length} 组 · {result.evaluation.baseline_metrics.rule_version} → {result.evaluation.candidate_metrics.rule_version}</span>}
              {result.evaluation && <span>regression_count = {result.regression_count}</span>}
              {result.status === "REJECTED_NOISY_FEEDBACK" && <span>批注审查阶段结束</span>}
            </div>
            {failedCases.length > 0 && <ul className="sop-failures">{failedCases.map((diff) => (
              <li key={diff.case_id}><strong>{diff.case_id}</strong> · {diff.title} · <VerdictBadge verdict={diff.actual_verdict_v1} /> → <VerdictBadge verdict={diff.actual_verdict_v2} /></li>
            ))}</ul>}
          </div>
        )}
      </div>
    </section>
  );
}

export function RegressionDashboard({ mode }: { mode: EngineMode }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<EvalRunResponse | undefined>(mode === "mock" ? mockEvaluation : undefined);
  const [busy, setBusy] = useState(mode === "live");
  const [error, setError] = useState<string>();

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
      const timer = window.setTimeout(() => void run(), 350);
      return () => { controller.abort(); window.clearTimeout(timer); };
    }
    void run();
    return () => controller.abort();
  }, [attempt, mode]);

  const passed = result?.release_gate_passed && result.regression_count === 0;
  return (
    <main className="dashboard" id="regression-dashboard">
      <div className="page-intro">
        <div><h1>版本回归门禁</h1><p>v1.0 → v2.0 · {mode === "mock" ? "离线回放" : "沙箱全量评测"}</p></div>
        <button type="button" className="primary-button" onClick={() => setAttempt((value) => value + 1)} disabled={busy}>
          <RotateCcw size={16} /> {busy ? "评测运行中…" : "运行全量回归"}
        </button>
      </div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div aria-busy={busy}>
        {result && (
          <>
            <div className={`gate ${passed ? "green" : "red"}`} role="status">
              {passed ? <ShieldCheck size={25} /> : <ShieldAlert size={25} />}
              <div><strong>{passed ? "RELEASE GATE PASSED" : "RELEASE GATE FAILED"}</strong><p>regression_count = {result.regression_count}</p></div>
              <span className="panel-count">{result.case_diffs.length} 组样本</span>
            </div>
            <div className="metrics">
              {metrics.map((metric) => <MetricCard key={metric.key} metric={metric} baseline={result.baseline_metrics} candidate={result.candidate_metrics} />)}
            </div>
          </>
        )}
      </div>
      <SopCard mode={mode} />
      {result && (
        <section className="panel" aria-labelledby="diff-title">
          <div className="panel-heading">
            <div className="heading-icon"><GitCompare size={17} /></div>
            <div><h2 id="diff-title">样本变更</h2><p>实际裁决 / 期望裁决</p></div>
            <span className="panel-count">{result.case_diffs.length} 组样本</span>
          </div>
          <div className="diff-table" tabIndex={0} role="region" aria-label="样本回归明细">
            <table>
              <thead><tr>{["案例", "商品", "v1.0", "v2.0", "变更分类", "证据命中", "说明"].map((heading) => <th scope="col" key={heading}>{heading}</th>)}</tr></thead>
              <tbody>
                {result.case_diffs.map((diff) => (
                  <tr key={diff.case_id}>
                    <th scope="row" className="mono">{diff.case_id}</th>
                    <td>{diff.title}</td>
                    <td><span className="verdict-pair"><VerdictBadge verdict={diff.actual_verdict_v1} /> / <VerdictBadge verdict={diff.expected_verdict_v1} /></span></td>
                    <td><span className="verdict-pair"><VerdictBadge verdict={diff.actual_verdict_v2} /> / <VerdictBadge verdict={diff.expected_verdict_v2} /></span></td>
                    <td><span className={`badge ${categories[diff.change_category]}`}>{diff.change_category}</span></td>
                    <td>{diff.evidence_matched ? "命中" : "未命中"}</td>
                    <td className="muted">{diff.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {!result && busy && <p className="empty-state" role="status"><Activity size={17} /> 等待全量评测结果…</p>}
      <div className="dashboard-footer"><FlaskConical size={14} /> {mode === "mock" ? "Contract MOCK" : "pi Harness LIVE"}</div>
    </main>
  );
}
