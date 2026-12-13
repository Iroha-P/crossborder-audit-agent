"use client";

import { useEffect, useState } from "react";
import { Activity, CircleAlert, FlaskConical, GitCompare, Layers, Play, Radio, RotateCw } from "lucide-react";
import { EvidencePane, type EvidenceSelection } from "@/components/evidence";
import { TimelinePane, VerdictPane } from "@/components/audit-panels";
import { RegressionDashboard } from "@/components/regression";
import { executeAudit, fetchCases, getMockAudit, mockCases } from "@/lib/api";
import type { AuditRequest, AuditResponse, CaseEntry, EngineMode, EvidenceAnchor, RuleVersion, VisualRegion } from "@/types/audit";

type View = "audit" | "regression";

const initialMode: EngineMode = process.env.NEXT_PUBLIC_API_MODE === "live" ? "live" : "mock";

function initialSelection(input: AuditRequest, result?: AuditResponse): EvidenceSelection {
  const anchor = result?.rule_results.flatMap((rule) => rule.evidence_anchors)[0];
  return anchor ? { fileId: anchor.file_id, page: anchor.page, anchor } : { fileId: input.materials[0].file_id, page: 1 };
}

function reviewPaneOnSmallScreens() {
  if (!window.matchMedia("(min-width: 1100px)").matches) {
    document.getElementById("evidence-pane")?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }
}

function AuditRun({ entry, mode, version }: { entry: CaseEntry; mode: EngineMode; version: RuleVersion }) {
  const input = entry.request;
  const initial = mode === "mock" ? getMockAudit(input.case_id, version) : undefined;
  const [result, setResult] = useState<AuditResponse | undefined>(initial);
  const [selection, setSelection] = useState(() => initialSelection(input, initial));
  const [attempt, setAttempt] = useState(0);
  const [visibleCount, setVisibleCount] = useState(initial?.agent_trace.length ?? 0);
  const [busy, setBusy] = useState(!initial);
  const [error, setError] = useState<string>();
  const steps = result ? [...result.agent_trace].sort((a, b) => a.step_order - b.step_order) : [];
  const visibleSteps = steps.slice(0, visibleCount);

  useEffect(() => {
    if (mode === "mock" && attempt === 0) return;
    const controller = new AbortController();
    let timer: number | undefined;
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    setVisibleCount(0);
    setSelection(initialSelection(input));

    async function run() {
      try {
        const response = await executeAudit({ ...input, rule_version: version }, mode, controller.signal);
        if (controller.signal.aborted) return;
        setResult(response);
        const count = response.agent_trace.length;
        setSelection(initialSelection(input, response));
        if (attempt === 0 || count < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          setVisibleCount(count);
          setBusy(false);
          return;
        }
        let visible = 1;
        setVisibleCount(visible);
        timer = window.setInterval(() => {
          visible += 1;
          setVisibleCount(visible);
          if (visible >= count) {
            window.clearInterval(timer);
            setBusy(false);
          }
        }, 260);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "无法取得审计结果");
        setBusy(false);
      }
    }

    void run();
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [attempt, input, mode, version]);

  function locate(anchor: EvidenceAnchor) {
    setSelection({ fileId: anchor.file_id, page: anchor.page, anchor });
    reviewPaneOnSmallScreens();
  }

  function inspect(region: VisualRegion) {
    setSelection({ fileId: region.file_id, page: region.page, region });
    reviewPaneOnSmallScreens();
  }

  const declaration = input.declaration;
  return (
    <>
      <div className="case-bar">
        <div>
          <h2>{declaration.title}</h2>
          <p><span className="mono">{declaration.sku_id}</span> · {declaration.category} · {declaration.target_market}</p>
        </div>
        <button type="button" className="primary-button" disabled={busy} onClick={() => setAttempt((value) => value + 1)}>
          {busy ? <RotateCw size={15} className="spin" /> : <Play size={15} />} {busy ? "沙箱审查中…" : "沙箱重审"}
        </button>
      </div>
      <dl className="declaration">
        {Object.entries(declaration.declared_attributes).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
      </dl>
      {error && <div className="error-banner" role="alert"><CircleAlert size={16} /> 审计请求失败 · {error}</div>}
      <div className="workbench-grid">
        <EvidencePane materials={input.materials} selection={selection} onSelect={setSelection} />
        <TimelinePane steps={visibleSteps} latency={busy ? undefined : result?.total_latency_ms} busy={busy} replay={attempt > 0} onInspect={inspect} />
        <VerdictPane result={busy ? undefined : result} busy={busy} selected={selection.anchor} onLocate={locate} />
      </div>
      <footer className="run-footer"><Activity size={14} /> {result && !busy ? result.audit_run_id : input.case_id}</footer>
    </>
  );
}

function Workbench({ mode, caseId, version, onCase, onVersion }: {
  mode: EngineMode;
  caseId: string;
  version: RuleVersion;
  onCase: (id: string) => void;
  onVersion: (version: RuleVersion) => void;
}) {
  const [cases, setCases] = useState<CaseEntry[]>(mode === "mock" ? mockCases : []);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const entry = cases.find((item) => item.case_id === caseId) ?? cases[0];

  useEffect(() => {
    if (mode === "mock") return;
    const controller = new AbortController();
    setError(undefined);
    void fetchCases(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setCases(data); },
      (err) => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "未知错误"); },
    );
    return () => controller.abort();
  }, [attempt, mode]);

  return (
    <main className="workbench" id="audit-workbench">
      <div className="page-intro">
        <div><h1>沙箱取证工作台</h1><p>pi Agent Loop × Case Sandbox × Kernel Hooks</p></div>
        <div className="case-controls">
          <label>审计案例
            <select value={entry?.case_id ?? ""} disabled={!entry} onChange={(event) => onCase(event.target.value)}>
              {!entry && <option value="">等待案例列表</option>}
              {cases.map((item) => <option value={item.case_id} key={item.case_id}>{item.case_id} · {item.request.declaration.title}</option>)}
            </select>
          </label>
          <label>规则版本
            <select value={version} onChange={(event) => onVersion(event.target.value as RuleVersion)}>
              <option value="v2.0">v2.0</option><option value="v1.0">v1.0</option>
            </select>
          </label>
        </div>
      </div>
      {entry ? (
        <AuditRun key={`${entry.case_id}:${version}`} entry={entry} mode={mode} version={version} />
      ) : error ? (
        <div className="error-banner" role="alert">
          <CircleAlert size={17} /><span>无法获取案例列表 · {error}。请检查 Harness API 是否可达。</span>
          <button type="button" className="secondary-button" onClick={() => setAttempt((value) => value + 1)}>重新加载</button>
        </div>
      ) : <p className="empty-state" role="status"><Activity size={17} /> 正在从 Harness 加载案例列表…</p>}
    </main>
  );
}

export default function AuditWorkbenchPage() {
  const [mode, setMode] = useState<EngineMode>(initialMode);
  const [view, setView] = useState<View>("audit");
  const [openedRegression, setOpenedRegression] = useState(false);
  const [caseId, setCaseId] = useState(mockCases[0].case_id);
  const [version, setVersion] = useState<RuleVersion>("v2.0");

  return (
    <>
      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand"><span className="brand-mark" aria-hidden="true">π</span><span><strong>智审跨境</strong><small>CrossBorder Audit</small></span></div>
          <nav className="workspace-nav" aria-label="工作区">
            <a href="/listings" style={{ color: "var(--accent)", padding: "8px", whiteSpace: "nowrap" }}>商品预审</a>
            <a href="/label" style={{ color: "var(--accent)", padding: "8px", whiteSpace: "nowrap" }}>单签核验</a>
            <button type="button" aria-current={view === "audit" ? "page" : undefined} onClick={() => setView("audit")}><Layers size={16} /> 取证工作台</button>
            <button type="button" aria-current={view === "regression" ? "page" : undefined}
              onClick={() => { setOpenedRegression(true); setView("regression"); }}><GitCompare size={16} /> 回归门禁</button>
          </nav>
          <div className="engine-switch" role="group" aria-label="执行模式">
            <button type="button" aria-pressed={mode === "mock"} onClick={() => setMode("mock")}><FlaskConical size={14} /> Contract MOCK</button>
            <button type="button" aria-pressed={mode === "live"} onClick={() => setMode("live")}><Radio size={14} /> pi Harness LIVE</button>
          </div>
        </div>
      </header>
      <div key={mode}>
        <div hidden={view !== "audit"}><Workbench mode={mode} caseId={caseId} version={version} onCase={setCaseId} onVersion={setVersion} /></div>
        {openedRegression && <div hidden={view !== "regression"}><RegressionDashboard mode={mode} /></div>}
      </div>
    </>
  );
}
