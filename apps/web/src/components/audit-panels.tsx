import { useEffect, useRef } from "react";
import {
  ArrowUpRight, Box, Check, Crop, FileSearch, GitPullRequest, Layers,
  ScanLine, ShieldAlert, ShieldCheck, Timer,
} from "lucide-react";
import type { AgentTraceStep, AuditResponse, EvidenceAnchor, Verdict, VisualRegion } from "@/types/audit";
import { materialNames } from "./evidence";

const actionStyles = {
  RULE_GREP: { icon: FileSearch, label: "规则检索", color: "blue" },
  OCR_SCAN: { icon: ScanLine, label: "OCR 扫描", color: "cyan" },
  VISUAL_CROP_ZOOM: { icon: Crop, label: "主动裁切放大", color: "amber" },
  SANDBOX_CHECK: { icon: Box, label: "沙箱核验", color: "teal" },
  COMPACTION_HOOK: { icon: Layers, label: "视觉 Token 折叠", color: "violet" },
  STOP_GATE_HOOK: { icon: ShieldCheck, label: "结案门禁", color: "green" },
} satisfies Record<AgentTraceStep["action_type"], { icon: typeof Check; label: string; color: string }>;

const verdicts = {
  PASS: { label: "合规放行", color: "green", icon: ShieldCheck },
  REJECT: { label: "违规驳回", color: "red", icon: ShieldAlert },
  UNCERTAIN: { label: "审慎待补件", color: "amber", icon: ShieldAlert },
} satisfies Record<Verdict, { label: string; color: string; icon: typeof Check }>;

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  return <span className={`badge ${verdicts[verdict].color}`}>{verdict}</span>;
}

export function TimelinePane({ steps, latency, busy, replay, onInspect }: {
  steps: AgentTraceStep[];
  latency?: number;
  busy: boolean;
  replay: boolean;
  onInspect: (region: VisualRegion) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (replay && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [steps.length, replay]);
  return (
    <section className="panel timeline-pane" aria-labelledby="timeline-title" aria-busy={busy}>
      <div className="panel-heading">
        <div className="heading-icon"><GitPullRequest size={17} /></div>
        <div><h2 id="timeline-title">执行轨迹</h2><p>pi Agent Loop · Kernel Hooks</p></div>
        {latency !== undefined && <span className="panel-count"><Timer size={13} /> {latency} ms</span>}
      </div>
      {steps.length > 0 ? (
        <ol className="timeline" ref={list} tabIndex={0} aria-label="沙箱执行事件">
          {steps.map((step) => {
            const { icon: Icon, color, label } = actionStyles[step.action_type];
            const veto = step.status === "VETO_RETRY";
            const region = step.visual_region;
            return (
              <li key={step.step_order} className={`timeline-step ${veto ? "veto" : ""}`}>
                <div className={`step-icon ${veto ? "red" : color}`}>{veto ? <ShieldAlert size={15} /> : <Icon size={15} />}</div>
                <div className="step-content">
                  <div className="step-top">
                    <strong>{label}</strong><span className="muted mono">{step.latency_ms} ms</span>
                  </div>
                  <div className="step-tags">
                    <span className={`badge ${color}`}>{step.action_type}</span>
                    {step.status !== "SUCCESS" && <span className={`badge ${veto ? "red" : "amber"}`}>{step.status}</span>}
                  </div>
                  <p>{step.summary}</p>
                  <div className="trace-source" title={step.tool_or_kb_name}>{step.agent_name}{step.tool_or_kb_name && ` / ${step.tool_or_kb_name}`}</div>
                  {step.estimated_visual_tokens_saved !== undefined && (
                    <div className="token-saved"><Layers size={13} /> 估算节省 {step.estimated_visual_tokens_saved.toLocaleString("en-US")} 视觉 Tokens</div>
                  )}
                  {region && <button type="button" className="text-button" onClick={() => onInspect(region)}><Crop size={13} /> 查看裁切区域 <ArrowUpRight size={12} /></button>}
                </div>
              </li>
            );
          })}
        </ol>
      ) : <p className="panel-empty">{busy ? "等待沙箱返回执行轨迹…" : "暂无执行轨迹"}</p>}
    </section>
  );
}

export function VerdictPane({ result, busy, selected, onLocate }: {
  result?: AuditResponse;
  busy: boolean;
  selected?: EvidenceAnchor;
  onLocate: (anchor: EvidenceAnchor) => void;
}) {
  const verdict = result && verdicts[result.overall_verdict];
  const Icon = verdict?.icon;
  return (
    <section className="panel verdict-pane" aria-labelledby="verdict-title" aria-busy={busy}>
      <div className="panel-heading">
        <div className="heading-icon"><ShieldCheck size={17} /></div>
        <div><h2 id="verdict-title">审计裁决</h2><p>StopGateHook · 证据锚定</p></div>
      </div>
      {result && verdict && Icon ? (
        <div className="verdict-content">
          <div className={`verdict-summary ${verdict.color}`}>
            <div className="verdict-top"><Icon size={20} /><strong>{verdict.label}</strong><VerdictBadge verdict={result.overall_verdict} /></div>
            <p>{result.summary}</p>
            <span className="source-label">{result.execution_source}</span>
          </div>
          {result.rule_results.map((rule) => (
            <article key={rule.rule_id} className="finding">
              <div className="finding-top">
                <span className="subtle mono">{rule.rule_id} · {rule.rule_version} · {rule.severity}</span>
                <VerdictBadge verdict={rule.verdict} />
              </div>
              <h3>{rule.rule_title}</h3>
              <p>{rule.reasoning}</p>
              {rule.remediation_suggestion && <p className="remediation">整改建议 · {rule.remediation_suggestion}</p>}
              {rule.evidence_anchors.map((anchor, i) => (
                <button type="button" className="anchor" key={`${anchor.file_id}:${anchor.page}:${i}`}
                  aria-pressed={selected === anchor} onClick={() => onLocate(anchor)}>
                  <FileSearch size={15} />
                  <span><strong>{materialNames[anchor.material_type]} · 第 {anchor.page} 页</strong><small>{anchor.quote || "定位待补件区域"}</small></span>
                  <ArrowUpRight size={14} />
                </button>
              ))}
            </article>
          ))}
        </div>
      ) : <p className="panel-empty">{busy ? "等待 StopGateHook 完成结案校验…" : "暂无审计裁决"}</p>}
    </section>
  );
}
