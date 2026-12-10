"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  FileSearch,
  GitCompare,
  Layers,
  Play,
  Sparkles,
} from "lucide-react";
import {
  executeAudit,
  executeRegressionEval,
  getMockCases,
} from "@/lib/api";
import {
  AuditMaterial,
  AuditRequest,
  AuditResponse,
  EvalRunResponse,
  EvidenceAnchor,
  RuleVersion,
  Verdict,
} from "@/types/audit";

const VERDICT_STYLE: Record<
  Verdict,
  { label: string; badge: string; border: string }
> = {
  PASS: {
    label: "PASS · 合规放行",
    badge: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
    border: "border-emerald-500/40 bg-emerald-950/30",
  },
  REJECT: {
    label: "REJECT · 违规驳回",
    badge: "bg-rose-500/20 text-rose-300 border-rose-500/40",
    border: "border-rose-500/40 bg-rose-950/30",
  },
  UNCERTAIN: {
    label: "UNCERTAIN · 眩光/模糊审慎待补件",
    badge: "bg-amber-500/20 text-amber-300 border-amber-500/40",
    border: "border-amber-500/40 bg-amber-950/30",
  },
};

export default function AuditWorkbenchPage() {
  const cases = getMockCases();
  const [activeTab, setActiveTab] = useState<"workbench" | "eval">("workbench");
  const [mode, setMode] = useState<"mock" | "live">(
    (process.env.NEXT_PUBLIC_API_MODE as "mock" | "live") === "live"
      ? "live"
      : "mock"
  );
  const [ruleVersion, setRuleVersion] = useState<RuleVersion>("v2.0");
  const [selectedCaseId, setSelectedCaseId] = useState<string>(
    cases[0].request.case_id
  );
  const [selectedMaterialId, setSelectedMaterialId] = useState<string>(
    cases[0].request.materials[0].file_id
  );
  const [activeAnchor, setActiveAnchor] = useState<EvidenceAnchor | null>(null);
  const [auditResult, setAuditResult] = useState<AuditResponse>(
    cases[0].response
  );
  const [evalResult, setEvalResult] = useState<EvalRunResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const currentReq: AuditRequest = {
    ...(cases.find((c) => c.request.case_id === selectedCaseId)?.request ||
      cases[0].request),
    rule_version: ruleVersion,
  };

  const currentMaterial: AuditMaterial =
    currentReq.materials.find((m) => m.file_id === selectedMaterialId) ||
    currentReq.materials[0];

  const handleRunAudit = async (reqOverride?: AuditRequest) => {
    const targetReq = reqOverride || currentReq;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await executeAudit(targetReq, mode);
      setAuditResult(res);
      const firstAnchor = res.rule_results[0]?.evidence_anchors[0] || null;
      setActiveAnchor(firstAnchor);
      if (firstAnchor) {
        setSelectedMaterialId(firstAnchor.file_id);
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to reach pi-audit-harness"
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRunEval = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await executeRegressionEval("v1.0", "v2.0", mode);
      setEvalResult(res);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Eval request failed");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const req = {
      ...(cases.find((c) => c.request.case_id === selectedCaseId)?.request ||
        cases[0].request),
      rule_version: ruleVersion,
    };
    setSelectedMaterialId(req.materials[0].file_id);
    void handleRunAudit(req);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCaseId, ruleVersion, mode]);

  useEffect(() => {
    if (activeTab === "eval" && !evalResult) {
      void handleRunEval();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const anchorsForCurrentMaterial = auditResult.rule_results
    .flatMap((r) => r.evidence_anchors)
    .filter((a) => a.file_id === currentMaterial.file_id);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-indigo-600 flex items-center justify-center font-bold">
            π
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-semibold text-base tracking-tight">
                CrossBorder-Audit-Harness (智审跨境)
              </h1>
              <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                pi Agent Loop × Case Sandbox × StopGate Hook
              </span>
            </div>
            <p className="text-xs text-slate-400">
              隔离沙箱法规懒加载 · 多模态主动裁切去眩光循环 · 像素级证据锚定与零退化门禁
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex rounded-lg bg-slate-800 p-1 text-xs">
            <button
              onClick={() => setActiveTab("workbench")}
              className={`px-3 py-1.5 rounded-md flex items-center gap-1.5 transition ${
                activeTab === "workbench"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> 沙箱取证工作台
            </button>
            <button
              onClick={() => setActiveTab("eval")}
              className={`px-3 py-1.5 rounded-md flex items-center gap-1.5 transition ${
                activeTab === "eval"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" /> 规则自进化回归门禁 (v1→v2)
            </button>
          </div>

          <select
            value={ruleVersion}
            onChange={(e) => setRuleVersion(e.target.value as RuleVersion)}
            className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
          >
            <option value="v2.0">规则树 v2.0 (纯纤维零容忍)</option>
            <option value="v1.0">规则树 v1.0 (旧版 ±5% 基线)</option>
          </select>

          <button
            onClick={() => setMode(mode === "mock" ? "live" : "mock")}
            className={`text-xs px-3 py-1.5 rounded-lg border transition ${
              mode === "live"
                ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                : "bg-slate-800 border-slate-700 text-slate-300"
            }`}
          >
            引擎: {mode === "live" ? "pi Harness LIVE" : "Contract MOCK"}
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="bg-rose-950/80 border-b border-rose-800 px-6 py-2 text-xs text-rose-200">
          Harness 连接提示（请确认 8000 端口已启动或切换回 Contract MOCK）：{errorMsg}
        </div>
      )}

      {activeTab === "workbench" ? (
        <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 p-4">
          {/* Left Pane */}
          <section className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <select
                value={selectedCaseId}
                onChange={(e) => setSelectedCaseId(e.target.value)}
                className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs font-medium"
              >
                {cases.map((c) => (
                  <option key={c.request.case_id} value={c.request.case_id}>
                    {c.request.case_id} · {c.request.declaration.title} (
                    {c.request.declaration.target_market})
                  </option>
                ))}
              </select>
              <button
                onClick={() => handleRunAudit()}
                disabled={loading}
                className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium px-3.5 py-2 rounded-lg flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                {loading ? "探查中..." : "沙箱重审"}
              </button>
            </div>

            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between text-slate-400">
                <span>SKU: {currentReq.declaration.sku_id}</span>
                <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200">
                  {currentReq.declaration.target_market} ·{" "}
                  {currentReq.declaration.category}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {Object.entries(currentReq.declaration.declared_attributes).map(
                  ([k, v]) => (
                    <div
                      key={k}
                      className="bg-slate-900 border border-slate-800/80 rounded px-2 py-1"
                    >
                      <span className="text-slate-400">{k}: </span>
                      <span className="text-slate-100 font-medium">{v}</span>
                    </div>
                  )
                )}
              </div>
            </div>

            <div className="flex gap-1.5">
              {currentReq.materials.map((m) => (
                <button
                  key={m.file_id}
                  onClick={() => setSelectedMaterialId(m.file_id)}
                  className={`flex-1 text-xs py-1.5 px-2 rounded-lg border truncate transition ${
                    m.file_id === currentMaterial.file_id
                      ? "bg-indigo-600/20 border-indigo-500 text-indigo-200"
                      : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {m.material_type}
                </button>
              ))}
            </div>

            <div className="relative flex-1 min-h-[320px] rounded-xl bg-slate-950 border border-slate-800 overflow-hidden flex flex-col justify-between p-4">
              <div className="text-xs text-slate-500 flex justify-between">
                <span>只读沙箱材料: evidence/{currentMaterial.file_name}</span>
                <span>证据锚点: {anchorsForCurrentMaterial.length}</span>
              </div>
              <div className="my-auto text-center text-xs text-slate-500 py-8">
                [ 多模态证据画布 · 点击右栏证据胶囊高亮 OCR/VLM 锁定 BBox ]
              </div>
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {anchorsForCurrentMaterial.map((anc, idx) => {
                  const [x1, y1, x2, y2] = anc.bbox;
                  const isFocused =
                    activeAnchor?.file_id === anc.file_id &&
                    activeAnchor?.quote === anc.quote;
                  return (
                    <rect
                      key={idx}
                      x={x1 * 100}
                      y={y1 * 100}
                      width={(x2 - x1) * 100}
                      height={(y2 - y1) * 100}
                      fill={
                        isFocused
                          ? "rgba(99, 102, 241, 0.24)"
                          : "rgba(148, 163, 184, 0.08)"
                      }
                      stroke={isFocused ? "#818cf8" : "#64748b"}
                      strokeWidth={isFocused ? "1.1" : "0.5"}
                    />
                  );
                })}
              </svg>
              {activeAnchor &&
                activeAnchor.file_id === currentMaterial.file_id && (
                  <div className="relative z-10 bg-indigo-950/90 border border-indigo-500/50 rounded-lg p-2.5 text-xs">
                    <div className="text-indigo-300 font-medium">
                      锚定区域 (Page {activeAnchor.page} · 置信度{" "}
                      {(activeAnchor.confidence * 100).toFixed(0)}%)
                    </div>
                    <div className="text-slate-100 mt-0.5 font-mono">
                      {activeAnchor.quote}
                    </div>
                  </div>
                )}
            </div>
          </section>

          {/* Center Pane: pi Harness Loop & Kernel Hooks Stream */}
          <section className="lg:col-span-3 bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-indigo-400" /> pi Harness Loop & Hooks
              </h2>
              <span className="text-xs text-slate-400">
                {auditResult.total_latency_ms} ms
              </span>
            </div>
            {Boolean(auditResult.compacted_tokens_saved) && (
              <div className="text-[11px] bg-indigo-950/50 border border-indigo-500/30 text-indigo-200 rounded-lg px-2.5 py-1.5">
                CompactionHook 已折叠旧轮切图：节省{" "}
                <strong>{auditResult.compacted_tokens_saved}</strong> 视觉 Tokens
              </div>
            )}
            <div className="space-y-3">
              {auditResult.harness_trace.map((step) => (
                <div
                  key={step.step_order}
                  className="rounded-lg bg-slate-950/80 border border-slate-800 p-3 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-indigo-300">
                      {step.step_order}. {step.actor}
                    </span>
                    <span className="text-slate-500">{step.latency_ms}ms</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px]">
                      {step.action_type}
                    </span>
                    {step.target_ref && (
                      <span className="text-[11px] text-slate-400 truncate font-mono">
                        {step.target_ref}
                      </span>
                    )}
                  </div>
                  <p className="text-slate-300 leading-relaxed">
                    {step.summary}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Right Pane */}
          <section className="lg:col-span-4 bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col gap-4">
            <div
              className={`rounded-xl border p-4 ${
                VERDICT_STYLE[auditResult.overall_verdict].border
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span
                  className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                    VERDICT_STYLE[auditResult.overall_verdict].badge
                  }`}
                >
                  {VERDICT_STYLE[auditResult.overall_verdict].label}
                </span>
                <span className="text-[11px] text-slate-400">
                  {auditResult.execution_source}
                </span>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">
                {auditResult.summary}
              </p>
            </div>

            <div className="space-y-3 overflow-y-auto">
              {auditResult.rule_results.map((rr) => (
                <div
                  key={rr.rule_id}
                  className="rounded-lg bg-slate-950/80 border border-slate-800 p-3.5 text-xs space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      {rr.rule_id} ({rr.rule_version}) · {rr.rule_title}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] shrink-0 ${
                        VERDICT_STYLE[rr.verdict].badge
                      }`}
                    >
                      {rr.verdict}
                    </span>
                  </div>
                  <p className="text-slate-300 leading-relaxed">
                    {rr.reasoning}
                  </p>
                  {rr.remediation_suggestion && (
                    <div className="text-slate-400 bg-slate-900 rounded p-2 border border-slate-800">
                      整改建议：{rr.remediation_suggestion}
                    </div>
                  )}
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] text-slate-400 flex items-center gap-1">
                      <FileSearch className="w-3.5 h-3.5" /> StopGate 已核验的证据锚点：
                    </div>
                    {rr.evidence_anchors.map((anc, i) => (
                      <button
                        key={i}
                        onClick={() => {
                          setSelectedMaterialId(anc.file_id);
                          setActiveAnchor(anc);
                        }}
                        className="w-full text-left rounded-md bg-slate-900 hover:bg-indigo-950/60 border border-slate-800 hover:border-indigo-500/50 px-2.5 py-1.5 transition flex items-center justify-between gap-2"
                      >
                        <span className="truncate font-mono text-[11px] text-indigo-200">
                          [{anc.material_type} P{anc.page}] {anc.quote}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          定位 →
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </main>
      ) : (
        <main className="flex-1 p-6 max-w-6xl w-full mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-indigo-400" />
                SopEvolutionGate 规则版本升级零退化门禁 (v1.0 → v2.0)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                在沙箱分支内验证新规生效且历史正确样本 0 退化，退化 &gt; 0 自动原子回滚
              </p>
            </div>
            <button
              onClick={handleRunEval}
              disabled={loading}
              className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium px-4 py-2 rounded-lg"
            >
              {loading ? "评测运行中..." : "运行沙箱全量回归评测"}
            </button>
          </div>

          {evalResult && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                  <div className="text-xs text-slate-400">裁决准确率 (v1 → v2)</div>
                  <div className="text-xl font-bold mt-1 text-emerald-300">
                    {(evalResult.baseline_metrics.verdict_accuracy * 100).toFixed(1)}% →{" "}
                    {(evalResult.candidate_metrics.verdict_accuracy * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                  <div className="text-xs text-slate-400">证据锚点命中率</div>
                  <div className="text-xl font-bold mt-1 text-indigo-300">
                    {(evalResult.candidate_metrics.evidence_hit_rate * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                  <div className="text-xs text-slate-400">模糊样本审慎识别率</div>
                  <div className="text-xl font-bold mt-1 text-amber-300">
                    {(evalResult.candidate_metrics.uncertain_precision * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl p-4">
                  <div className="text-xs text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> 历史样本退化数
                  </div>
                  <div className="text-xl font-bold mt-1 text-emerald-200">
                    {evalResult.regression_count} (GATE PASSED)
                  </div>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="p-3">案例 ID</th>
                      <th className="p-3">商品标题</th>
                      <th className="p-3">v1.0 实际/期望</th>
                      <th className="p-3">v2.0 实际/期望</th>
                      <th className="p-3">变更归类</th>
                      <th className="p-3">评测说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {evalResult.case_diffs.map((d) => (
                      <tr key={d.case_id}>
                        <td className="p-3 font-mono">{d.case_id}</td>
                        <td className="p-3 font-medium">{d.title}</td>
                        <td className="p-3">
                          {d.actual_verdict_v1} / {d.expected_verdict_v1}
                        </td>
                        <td className="p-3 font-semibold text-indigo-300">
                          {d.actual_verdict_v2} / {d.expected_verdict_v2}
                        </td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200">
                            {d.change_category}
                          </span>
                        </td>
                        <td className="p-3 text-slate-400">{d.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </main>
      )}
    </div>
  );
}
