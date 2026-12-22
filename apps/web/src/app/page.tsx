"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  ClipboardPlus,
  GitCompare,
  PanelRight,
  PanelRightClose,
  Play,
  RotateCw,
} from "lucide-react";
import { ClaudeShell } from "@/components/claude-shell";
import { EvidencePane, type EvidenceSelection } from "@/components/evidence";
import { EditorialReport, ThinkingBlock, VersionPair } from "@/components/audit-panels";
import { RegressionDashboard } from "@/components/regression";
import { executeAudit, fetchCases, getMockAudit, mockCases } from "@/lib/api";
import { linkExistingKernelRun } from "@/lib/opsApi";
import type {
  AuditRequest,
  AuditResponse,
  CaseEntry,
  EngineMode,
  EvidenceAnchor,
  RuleVersion,
  Verdict,
  VisualRegion,
} from "@/types/audit";

type View = "audit" | "regression";

const initialMode: EngineMode = process.env.NEXT_PUBLIC_API_MODE === "live" ? "live" : "mock";

const categoryText: Record<string, string> = {
  APPAREL: "服装",
  KIDS_TOYS_APPAREL: "童装",
  SMALL_APPLIANCE: "小家电",
  COSMETICS: "美妆",
};

const marketText: Record<string, string> = {
  US: "美国站 (US)",
  EU: "欧盟站 (EU)",
  GLOBAL: "全球站",
};

const fieldLabels: Record<string, string> = {
  composition: "申报成分",
  country_of_origin: "产地",
  care_instructions: "洗护说明",
  plug_type: "插头",
  marketing_claim: "宣传语",
  rated_voltage: "额定电压",
  ingredients: "成分",
  net_content: "净含量",
  cpc_cert_no: "CPC 编号",
  ce_cert_no: "CE 编号",
  tracking_label_batch: "追踪批号",
};

interface IndexedAnchor {
  anchor: EvidenceAnchor;
  verdict: Verdict;
  ruleId: string;
}

function listAnchors(result?: AuditResponse): IndexedAnchor[] {
  if (!result) return [];
  return result.rule_results.flatMap((rule) =>
    rule.evidence_anchors.map((anchor) => ({ anchor, verdict: rule.verdict, ruleId: rule.rule_id })),
  );
}

function initialSelection(input: AuditRequest, result?: AuditResponse): EvidenceSelection {
  const relevant = result?.rule_results.find((r) => r.verdict === result.overall_verdict && r.evidence_anchors.length);
  const chosenRule = relevant ?? result?.rule_results.find((r) => r.evidence_anchors.length);
  const anchor =
    chosenRule?.evidence_anchors.find((a) => a.material_type === "CERTIFICATE") ?? chosenRule?.evidence_anchors[0];
  return anchor && chosenRule
    ? {
        fileId: anchor.file_id,
        page: anchor.page,
        anchor,
        verdict: chosenRule.verdict,
        ruleId: chosenRule.rule_id,
      }
    : { fileId: input.materials[0].file_id, page: 1 };
}

function scrollArtifactOnNarrow() {
  if (!window.matchMedia("(min-width: 1181px)").matches) {
    document.getElementById("evidence-pane")?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }
}

function AuditRunView({
  cases,
  entry,
  mode,
  version,
  onMode,
  onCase,
  onVersion,
}: {
  cases: CaseEntry[];
  entry: CaseEntry;
  mode: EngineMode;
  version: RuleVersion;
  onMode: (mode: EngineMode) => void;
  onCase: (id: string) => void;
  onVersion: (version: RuleVersion) => void;
}) {
  const input = entry.request;
  const initial = mode === "mock" ? getMockAudit(input.case_id, version) : undefined;
  const [result, setResult] = useState<AuditResponse | undefined>(initial);
  const [selection, setSelection] = useState(() => initialSelection(input, initial));
  const [attempt, setAttempt] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [other, setOther] = useState<AuditResponse>();
  const [compareError, setCompareError] = useState(false);
  const [artifactOpen, setArtifactOpen] = useState(true);
  const [showAllDecl, setShowAllDecl] = useState(false);
  const [busy, setBusy] = useState(!initial);
  const [error, setError] = useState<string>();
  const [opsLinking, setOpsLinking] = useState(false);
  const [opsNotice, setOpsNotice] = useState<{ ticketId?: string; runId?: string; error?: string }>();

  const alternate: RuleVersion = version === "v2.0" ? "v1.0" : "v2.0";
  const steps = result ? [...result.agent_trace].sort((a, b) => a.step_order - b.step_order) : [];
  const indexedAnchors = listAnchors(result);
  const anchorIdx = selection.anchor ? indexedAnchors.findIndex((item) => item.anchor === selection.anchor) : -1;

  useEffect(() => {
    if (mode === "mock" && attempt === 0) return;
    const controller = new AbortController();
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    setSelection(initialSelection(input));

    async function run() {
      try {
        const response = await executeAudit({ ...input, rule_version: version }, mode, controller.signal);
        if (controller.signal.aborted) return;
        if (response.case_id !== input.case_id || response.rule_version !== version) {
          throw new Error("返回的案件或规则版本不一致，请重试。");
        }
        setResult(response);
        setSelection(initialSelection(input, response));
        setBusy(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "无法取得审计结果");
        setBusy(false);
      }
    }

    void run();
    return () => controller.abort();
  }, [attempt, input, mode, version]);

  useEffect(() => {
    if (!comparing || !result || other) return;
    const controller = new AbortController();
    setCompareError(false);
    executeAudit({ ...input, rule_version: alternate }, mode, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response.case_id !== input.case_id || response.rule_version !== alternate) {
          throw new Error("对照版本不匹配");
        }
        setOther(response);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCompareError(true);
      });
    return () => controller.abort();
  }, [alternate, comparing, input, mode, other, result]);

  function locate(anchor: EvidenceAnchor, verdict: Verdict, ruleId: string) {
    setArtifactOpen(true);
    setSelection({ fileId: anchor.file_id, page: anchor.page, anchor, verdict, ruleId });
    scrollArtifactOnNarrow();
  }

  function inspect(region: VisualRegion) {
    setArtifactOpen(true);
    setSelection({
      fileId: region.file_id,
      page: region.page,
      region,
      verdict: region.is_legible ? "PASS" : "UNCERTAIN",
      ruleId: "局部复核",
    });
    scrollArtifactOnNarrow();
  }

  function stepAnchor(offset: number) {
    if (!indexedAnchors.length) return;
    const start = anchorIdx < 0 && offset < 0 ? 0 : anchorIdx;
    const next = indexedAnchors[(start + offset + indexedAnchors.length) % indexedAnchors.length];
    locate(next.anchor, next.verdict, next.ruleId);
  }

  const declaration = input.declaration;
  const attrEntries = Object.entries(declaration.declared_attributes);
  const visibleAttrs = showAllDecl ? attrEntries : attrEntries.slice(0, 2);

  const topbarLeft = (
    <div className="topbar-crumb">
      <strong>{input.case_id}</strong>
      <span className="crumb-sep" aria-hidden="true" />
      <span className="tabular">{declaration.sku_id}</span>
      <span className="crumb-sep" aria-hidden="true" />
      <span>
        {categoryText[declaration.category] ?? declaration.category} · {declaration.target_market}
      </span>
    </div>
  );

  const topbarRight = (
    <>
      <div className="claude-segmented" role="group" aria-label="切换规则版本">
        {(["v1.0", "v2.0"] as const).map((ver) => (
          <button
            key={ver}
            type="button"
            className="tabular"
            aria-pressed={version === ver}
            onClick={() => onVersion(ver)}
          >
            {ver}
          </button>
        ))}
      </div>

      <button
        type="button"
        className="claude-btn-quiet"
        disabled={!result || busy}
        aria-expanded={comparing}
        onClick={() => setComparing((v) => !v)}
      >
        <GitCompare size={13.5} />
        {comparing ? "收起对比" : "对比版本"}
      </button>

      <button
        type="button"
        className="claude-btn-quiet"
        aria-pressed={artifactOpen}
        onClick={() => setArtifactOpen((v) => !v)}
        title={artifactOpen ? "收起原件面板" : "展开原件面板"}
      >
        {artifactOpen ? <PanelRightClose size={14} /> : <PanelRight size={14} />}
        原件
      </button>

      {mode === "live" && result && !busy && (
        <button
          type="button"
          className="claude-btn-quiet"
          disabled={opsLinking}
          onClick={async () => {
            setOpsLinking(true);
            setOpsNotice(undefined);
            try {
              const linked = await linkExistingKernelRun({
                audit_request: { ...input, rule_version: version },
                audit_response: result,
              });
              setOpsNotice({ ticketId: linked.ticket_id, runId: linked.run_id });
            } catch (err) {
              setOpsNotice({
                error: `运营服务未启动或暂不可达，原工作台不受影响（${err instanceof Error ? err.message : "连接失败"}）`,
              });
            } finally {
              setOpsLinking(false);
            }
          }}
        >
          <ClipboardPlus size={13.5} />
          {opsLinking ? "建单中…" : "转运营工单"}
        </button>
      )}

      <button
        type="button"
        className="claude-btn-ink"
        disabled={busy}
        onClick={() => {
          setComparing(false);
          setOther(undefined);
          setAttempt((value) => value + 1);
        }}
      >
        {busy ? <RotateCw size={13.5} className="spin" /> : <Play size={12.5} />}
        {busy ? "审核中…" : mode === "live" ? "重新审核" : "重新核验"}
      </button>
    </>
  );

  return (
    <ClaudeShell
      active="audit"
      mode={mode}
      onMode={onMode}
      cases={cases}
      activeCaseId={entry.case_id}
      onSelectCase={onCase}
      versionForDots={version}
      topbarLeft={topbarLeft}
      topbarRight={topbarRight}
    >
      <main className={`claude-split ${artifactOpen ? "" : "artifact-closed"}`} id="audit-workbench">
        <div className="claude-stream">
          <header className="case-header">
            <h1>{declaration.title}</h1>
            <p className="case-subtitle">
              <span>{declaration.sku_id}</span>
              <span>·</span>
              <span>
                {categoryText[declaration.category] ?? declaration.category} ·{" "}
                {marketText[declaration.target_market] ?? declaration.target_market}
              </span>
              <span>·</span>
              <span>随附 {input.materials.length} 份审核原件</span>
            </p>
          </header>

          <section className="apple-group" aria-label="商家提交的申报参数">
            {visibleAttrs.map(([key, value], idx) => (
              <div className="apple-kv-row" key={key}>
                <span className="apple-kv-label">{fieldLabels[key] ?? key}</span>
                <span className={`apple-kv-val ${idx === 0 ? "is-accent" : ""}`}>{value}</span>
              </div>
            ))}
            {showAllDecl && (
              <div className="apple-kv-row">
                <span className="apple-kv-label">适用人群</span>
                <span className="apple-kv-val">{declaration.target_audience}</span>
              </div>
            )}
            {attrEntries.length > 2 && (
              <button
                type="button"
                className="apple-kv-trigger"
                aria-expanded={showAllDecl}
                onClick={() => setShowAllDecl((v) => !v)}
              >
                <span>{showAllDecl ? "收起其余申报字段" : "查看全部申报字段"}</span>
                <span className="apple-kv-trigger-right">
                  {attrEntries.length} 项 {showAllDecl ? <ChevronUp size={13.5} /> : <ChevronDown size={13.5} />}
                </span>
              </button>
            )}
          </section>

          {error && (
            <div className="error-banner" role="alert">
              <CircleAlert size={15} /> 审计请求失败 · {error}
            </div>
          )}

          {opsNotice?.ticketId && (
            <div className="empty-state" role="status">
              已按本次真实运行 <span className="mono">{opsNotice.runId}</span> 创建关联工单{" "}
              <strong>{opsNotice.ticketId}</strong>。
              <a href={`/ops?ticket=${encodeURIComponent(opsNotice.ticketId)}`} style={{ color: "var(--brand)", fontWeight: 600 }}>
                前往运营工作台打开同一运行证据
              </a>
            </div>
          )}

          {opsNotice?.error && (
            <div className="empty-state" role="status">
              <CircleAlert size={14} /> {opsNotice.error}
            </div>
          )}

          {comparing && result && (
            <div aria-live="polite">
              {other ? (
                <VersionPair current={result} other={other} />
              ) : compareError ? (
                <div role="alert" className="error-banner">
                  <CircleAlert size={15} /> 无法取得对照版本结果，请收起对比后重试。
                </div>
              ) : (
                <div className="empty-state">
                  <Activity size={15} /> 正在加载 {alternate} 同案结论…
                </div>
              )}
            </div>
          )}

          <ThinkingBlock
            steps={steps}
            latency={busy ? undefined : result?.total_latency_ms}
            busy={busy}
            replay={mode === "mock"}
            onInspect={inspect}
          />

          <EditorialReport result={busy ? undefined : result} busy={busy} selected={selection.anchor} onLocate={locate} />
        </div>

        {artifactOpen && (
          <EvidencePane
            materials={input.materials}
            selection={selection}
            onSelect={setSelection}
            anchorCount={indexedAnchors.length}
            anchorIndex={anchorIdx}
            onStepAnchor={stepAnchor}
          />
        )}
      </main>
    </ClaudeShell>
  );
}

function Workbench({
  mode,
  caseId,
  version,
  onMode,
  onCase,
  onVersion,
}: {
  mode: EngineMode;
  caseId: string;
  version: RuleVersion;
  onMode: (mode: EngineMode) => void;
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
      (data) => {
        if (!controller.signal.aborted) setCases(data);
      },
      (err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "未知错误");
      },
    );
    return () => controller.abort();
  }, [attempt, mode]);

  if (entry) {
    return (
      <AuditRunView
        key={`${entry.case_id}:${version}`}
        cases={cases}
        entry={entry}
        mode={mode}
        version={version}
        onMode={onMode}
        onCase={onCase}
        onVersion={onVersion}
      />
    );
  }

  return (
    <ClaudeShell active="audit" mode={mode} onMode={onMode} topbarLeft={<span className="topbar-crumb"><strong>审核工作台</strong></span>}>
      <main className="editorial-page" id="audit-workbench">
        {error ? (
          <div className="error-banner" role="alert">
            <CircleAlert size={16} />
            <span>无法获取案例列表 · {error}。请检查 Harness API 是否可达。</span>
            <button type="button" className="claude-btn-quiet" onClick={() => setAttempt((value) => value + 1)}>
              重新加载
            </button>
          </div>
        ) : (
          <div className="empty-state" role="status">
            <Activity size={16} /> 正在加载待审案例列表…
          </div>
        )}
      </main>
    </ClaudeShell>
  );
}

export default function AuditWorkbenchPage() {
  const [mode, setMode] = useState<EngineMode>(initialMode);
  const [view, setView] = useState<View>("audit");
  const [caseId, setCaseId] = useState(mockCases[0].case_id);
  const [version, setVersion] = useState<RuleVersion>("v2.0");

  useEffect(() => {
    function syncView() {
      setView(location.hash === "#regression" ? "regression" : "audit");
    }
    syncView();
    window.addEventListener("hashchange", syncView);
    return () => window.removeEventListener("hashchange", syncView);
  }, []);

  return (
    <div key={mode}>
      {view === "audit" ? (
        <Workbench
          mode={mode}
          caseId={caseId}
          version={version}
          onMode={setMode}
          onCase={setCaseId}
          onVersion={setVersion}
        />
      ) : (
        <RegressionDashboard mode={mode} onMode={setMode} />
      )}
    </div>
  );
}
