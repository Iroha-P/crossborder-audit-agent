"use client";

import { useState } from "react";
import { Download, Play, Plus, Upload, X } from "lucide-react";
import { ClaudeShell } from "@/components/claude-shell";
import s from "./page.module.css";

const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");

const names = {
  DIFFERENCE: "比例差异",
  VARIANT: "核对色款",
  PART: "核对部位",
  CATEGORY: "核对品类",
  QUALIFIER: "限定条件",
  CLAIM: "缺少申报",
  MISSING: "证据不足",
  MATCH: "文案相符",
};

type ReasonKey = keyof typeof names;
type Listing = { product_id: string; title: string; lines: string[] };
type Evidence = {
  line: number;
  quote: string;
  scope?: ReasonKey;
  complete: boolean;
  difference: boolean;
  values: Record<string, number>;
};
type Result = {
  product_id: string;
  title: string;
  reason: ReasonKey;
  action: string;
  numeric_difference: boolean;
  fingerprint: string;
  version: string;
  evidence: Evidence[];
};
type Note = { decision: string; reason: string };

const examples: Listing[] = [
  { product_id: "TEE-NAVY", title: "100% Cotton Navy T-Shirt", lines: ["100% Cotton", "Ash 99% Cotton, 1% Polyester"] },
  { product_id: "COAT-01", title: "100% Wool Jacket", lines: ["Shell 100% Wool", "Lining 100% Polyester"] },
  { product_id: "SOCK-02", title: "100% Cotton Socks", lines: ["92% Cotton / 5% Polyester / 3% Spandex"] },
  { product_id: "TEE-02", title: "100% Cotton T-shirt", lines: ["Cotton", "Machine wash cold"] },
  { product_id: "SILK-03", title: "100% Silk Shirt", lines: ["100% Silk", "Do not bleach"] },
];

const decisions = ["待补件", "排除误报", "转人工核查", "已核对相符"] as const;

function saveFile(data: object) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "listing-review-" + Date.now() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function toneForReason(reason: ReasonKey, diff: boolean): { dot: string; toneClass: string } {
  if (reason === "MATCH") return { dot: "pass", toneClass: "tone-pass" };
  if (reason === "DIFFERENCE" || diff) return { dot: "reject", toneClass: "tone-reject" };
  return { dot: "uncertain", toneClass: "tone-uncertain" };
}

export default function ListingsPage() {
  const [input, setInput] = useState<Listing>(examples[0]);
  const [rows, setRows] = useState<Result[]>([]);
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const [filter, setFilter] = useState("全部");
  const [selection, setSelection] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [source, setSource] = useState("");
  const [showIntake, setShowIntake] = useState(false);
  const [draft, setDraft] = useState<Note>({ decision: "待补件", reason: "" });

  const diffCount = rows.filter((r) => r.numeric_difference).length;
  const scopeCount = rows.filter((r) => ["VARIANT", "PART", "QUALIFIER", "CATEGORY"].includes(r.reason)).length;
  const doneCount = rows.filter((r) => Boolean(notes[r.fingerprint])).length;

  const visible = rows.filter((r) => {
    if (filter === "全部") return true;
    if (filter === "有数字差异") return r.numeric_difference;
    if (filter === "需核对归属") return ["VARIANT", "PART", "QUALIFIER", "CATEGORY"].includes(r.reason);
    if (filter === "已完成") return Boolean(notes[r.fingerprint]);
    if (filter === "未处理") return !notes[r.fingerprint];
    return filter === r.reason;
  });

  const active = visible.find((r) => r.fingerprint === selection) ?? visible[0];

  function resetDraft() {
    setSelection("");
    setDraft({ decision: "待补件", reason: "" });
  }

  async function run(items: Listing[], label: string, prior: Record<string, Note> = {}) {
    setError("");
    setPending(true);
    try {
      const body = JSON.stringify(items);
      if (!Array.isArray(items) || items.length < 1 || items.length > 500 || new Blob([body]).size > 1048576) {
        throw Error("每批 1 至 500 条，商品文本合计不超过 1 MiB。");
      }
      const res = await fetch(base + "/api/v1/audit/listings", {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(20000),
        redirect: "error",
        cache: "no-store",
      });
      if (!res.ok) throw Error("请检查编号是否重复、标题是否为空、每条卖点是否为单行文字。");
      const data: { items: Result[] } = await res.json();
      const restored: Record<string, Note> = {};
      for (const row of data.items) {
        const n = prior?.[row.fingerprint];
        if (
          n &&
          (decisions as readonly string[]).includes(n.decision) &&
          typeof n.reason === "string" &&
          n.reason.trim() &&
          n.reason.length <= 500
        ) {
          restored[row.fingerprint] = n;
        }
      }
      setRows(data.items);
      setSource(label);
      setFilter("全部");
      setNotes(restored);
      setShowIntake(false);
      resetDraft();
    } catch (e) {
      setError(e instanceof TypeError ? "审核服务无法连接，请检查网络或服务状态。" : String(e));
    } finally {
      setPending(false);
    }
  }

  async function loadFile(file: File) {
    try {
      if (file.size > 10 * 1024 * 1024) throw Error();
      const data = JSON.parse(await file.text());
      const values = Array.isArray(data) ? data : data.items;
      if (!Array.isArray(values)) throw Error();
      await run(
        values.map(({ product_id, title, lines }: Listing) => ({ product_id, title, lines })),
        "本地导入",
        data.notes,
      );
    } catch {
      setError("无法读取，请使用不超过 10 MiB 的 JSON 数组或已导出的复核记录。");
    }
  }

  function exportRows() {
    saveFile({
      exported_at: new Date().toISOString(),
      source,
      items: rows.map((r) => ({ product_id: r.product_id, title: r.title, lines: r.evidence.map((e) => e.quote) })),
      results: rows,
      notes,
    });
  }

  return (
    <ClaudeShell
      active="listings"
      topbarLeft={
        <div className="topbar-crumb">
          <strong>商品预审</strong>
          <span className="crumb-sep" aria-hidden="true" />
          <span>英文成分与归属筛查</span>
        </div>
      }
      topbarRight={
        <>
          <button
            type="button"
            className="claude-btn-quiet"
            disabled={pending}
            onClick={() => void run(examples, "合成示例")}
          >
            <Play size={13} /> 试跑 5 个示例
          </button>
          <button
            type="button"
            className="claude-btn-quiet"
            aria-expanded={showIntake}
            onClick={() => setShowIntake((v) => !v)}
          >
            <Plus size={14} /> 导入 / 录入
          </button>
          <button type="button" className="claude-btn-ink" disabled={!rows.length || pending} onClick={exportRows}>
            <Download size={14} /> 导出复核 JSON
          </button>
        </>
      }
    >
      <main className="editorial-page">
        <div className="editorial-page-head">
          <div>
            <h1>商品成分文案预审</h1>
            <p>先区分同一商品页内的色款、部位与限定语，再比对成分数字，避免把共享卖点误判为违规。</p>
          </div>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        {showIntake && (
          <section className={s.composerCard} aria-label="录入或导入待审商品">
            <div className={s.composerHead}>
              <h2>录入单条商品或导入 JSON 批次</h2>
              <button
                type="button"
                className="ghost-icon-btn"
                aria-label="关闭录入面板"
                onClick={() => setShowIntake(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className={s.composerFields}>
              <label className={s.field}>
                商品编号 (SKU)
                <input value={input.product_id} onChange={(e) => setInput({ ...input, product_id: e.target.value })} />
              </label>
              <label className={s.field}>
                商品标题
                <input value={input.title} onChange={(e) => setInput({ ...input, title: e.target.value })} />
              </label>
              <label className={s.field}>
                卖点文本（每行一条）
                <textarea
                  rows={2}
                  value={input.lines.join("\n")}
                  onChange={(e) => setInput({ ...input, lines: e.target.value.split("\n") })}
                />
              </label>
            </div>
            <div className={s.composerFoot}>
              <div className={s.btnGroup}>
                <button
                  type="button"
                  className="claude-btn-clay"
                  disabled={pending}
                  onClick={() => void run([input], "输入核验")}
                >
                  {pending ? "核验中…" : "核验当前商品"}
                </button>
                <label className={s.fileTrigger}>
                  <Upload size={14} /> 导入 JSON 文件
                  <input
                    type="file"
                    accept=".json"
                    disabled={pending}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void loadFile(f);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
              <details className={s.hintDetails}>
                <summary>查看导入格式（最多 500 条 / 1 MiB）</summary>
                <pre>{JSON.stringify(examples.slice(0, 1), null, 2)}</pre>
              </details>
            </div>
          </section>
        )}

        {rows.length > 0 ? (
          <>
            <div className={s.summaryGrid} role="group" aria-label="队列快速筛选">
              <button type="button" className={s.kpiCard} aria-pressed={filter === "全部"} onClick={() => setFilter("全部")}>
                <span className={s.kpiLabel}>本批待审商品（{source}）</span>
                <span className={s.kpiValue}>{rows.length}</span>
              </button>
              <button
                type="button"
                className={s.kpiCard}
                aria-pressed={filter === "有数字差异"}
                onClick={() => setFilter("有数字差异")}
              >
                <span className={s.kpiLabel}>存在比例数字差异</span>
                <span className={`${s.kpiValue} ${s.reject}`}>{diffCount}</span>
              </button>
              <button
                type="button"
                className={s.kpiCard}
                aria-pressed={filter === "需核对归属"}
                onClick={() => setFilter("需核对归属")}
              >
                <span className={s.kpiLabel}>需核对色款 / 部位 / 限定</span>
                <span className={`${s.kpiValue} ${s.uncertain}`}>{scopeCount}</span>
              </button>
              <button
                type="button"
                className={s.kpiCard}
                aria-pressed={filter === "已完成"}
                onClick={() => setFilter("已完成")}
              >
                <span className={s.kpiLabel}>已完成人工复核</span>
                <span className={`${s.kpiValue} ${s.pass}`}>
                  {doneCount} / {rows.length}
                </span>
              </button>
            </div>

            <div className={s.split}>
              <section className={s.queueSurface} aria-label="商品预审队列">
                <div className={s.queueToolbar}>
                  <strong>显示 {visible.length} 条</strong>
                  <select
                    aria-label="按原因筛选"
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      resetDraft();
                    }}
                  >
                    {["全部", "有数字差异", "需核对归属", "未处理", "已完成"].map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                    {Object.entries(names).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v} ({rows.filter((r) => r.reason === k).length})
                      </option>
                    ))}
                  </select>
                </div>

                <div className={s.queueList}>
                  {visible.length > 0 ? (
                    visible.map((r) => {
                      const tone = toneForReason(r.reason, r.numeric_difference);
                      return (
                        <button
                          key={r.fingerprint}
                          type="button"
                          className={s.queueItem}
                          aria-pressed={active === r}
                          onClick={() => {
                            resetDraft();
                            setSelection(r.fingerprint);
                          }}
                        >
                          <div className={s.queueTop}>
                            <span className={s.skuName}>
                              <span className={`${s.dot} ${s[tone.dot]}`} aria-hidden="true" />
                              {r.product_id}
                            </span>
                            <span className={`claude-pill ${tone.toneClass}`}>{names[r.reason]}</span>
                          </div>
                          <div className={s.queueTitle}>{r.title}</div>
                          <div className={s.queueMeta}>
                            <span>{r.numeric_difference ? "含数字差异" : "无数字冲突"}</span>
                            <span>{notes[r.fingerprint]?.decision ?? "未处理"}</span>
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    <p className="subtle" style={{ padding: 20 }}>
                      此筛选条件下没有待查看的商品。
                    </p>
                  )}
                </div>
              </section>

              <section className={s.detailSurface} aria-label="商品预审详情">
                {active ? (
                  <div className={s.detailBody}>
                    <div className={`${s.issueLead} ${toneForReason(active.reason, active.numeric_difference).toneClass}`}>
                      <div className={s.issueLeadTop}>
                        <h2>
                          {names[active.reason]} · {active.product_id}
                        </h2>
                        <span className={`claude-pill ${toneForReason(active.reason, active.numeric_difference).toneClass}`}>
                          {active.numeric_difference ? "数字有差异" : "文案归属提示"}
                        </span>
                      </div>
                      <p>{active.action}</p>
                    </div>

                    <div className={s.titlePrompt}>
                      <span>商家申报标题</span>
                      <strong>{active.title}</strong>
                    </div>

                    <div className={s.linesWrap}>
                      {active.evidence.map((e) => {
                        const cls = e.difference ? s.isDiff : e.scope ? s.isScope : "";
                        const parsed = Object.entries(e.values)
                          .map(([k, v]) => `${v}% ${k}`)
                          .join(" · ");
                        return (
                          <div key={e.line} className={`${s.evidenceLine} ${cls}`}>
                            <div className={s.lineHead}>
                              <span>
                                卖点第 {e.line} 行 {e.scope ? `· ${names[e.scope]}` : ""}
                              </span>
                              <span>{e.complete ? (e.difference ? "比例存在差异" : "已解析完整比例") : "无完整比例"}</span>
                            </div>
                            <div className={s.lineQuote}>{e.quote}</div>
                            {parsed && <div className={s.lineValues}>{parsed}</div>}
                          </div>
                        );
                      })}
                    </div>

                    {notes[active.fingerprint] && (
                      <div className={s.savedNote}>
                        已记录复核意见：{notes[active.fingerprint].decision} · {notes[active.fingerprint].reason}
                      </div>
                    )}

                    <div className={s.reviewBox}>
                      <div className="claude-segmented" role="group" aria-label="选择人工处置方式">
                        {decisions.map((d) => (
                          <button
                            key={d}
                            type="button"
                            aria-pressed={draft.decision === d}
                            onClick={() => setDraft({ ...draft, decision: d })}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                      <div className={s.reviewInputRow}>
                        <input
                          maxLength={500}
                          aria-label="处理依据"
                          placeholder="填写复核依据或定向补件要求（例如：请补拍藏青色面料缝标）"
                          value={draft.reason}
                          onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
                        />
                        <button
                          type="button"
                          className="claude-btn-ink"
                          disabled={!draft.reason.trim() || pending}
                          onClick={() => {
                            setNotes({ ...notes, [active.fingerprint]: draft });
                            setDraft({ decision: "待补件", reason: "" });
                          }}
                        >
                          保存处理意见
                        </button>
                      </div>
                      <div className={s.reviewFoot}>
                        <span>预审仅做人工辅助，不自动处罚或放行</span>
                        <span className="tabular">
                          {active.version} · {active.fingerprint.slice(0, 12)}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="subtle" style={{ padding: 20 }}>
                    请在左侧选择一件商品查看预审明细。
                  </p>
                )}
              </section>
            </div>
          </>
        ) : (
          <section className={s.emptyHero}>
            <h2>准备开始服装成分文案预审</h2>
            <p>
              一键加载 5 条覆盖多色款、面料/里料、混纺与缺比例的合成服装示例，或导入本地 JSON 批次（支持 Amazon ESCI 导出队列）。
            </p>
            <div className={s.btnGroup}>
              <button
                type="button"
                className="claude-btn-ink"
                disabled={pending}
                onClick={() => void run(examples, "合成示例")}
              >
                <Play size={13} /> {pending ? "正在核验…" : "立即试跑 5 个示例"}
              </button>
              <label className={s.fileTrigger}>
                <Upload size={14} /> 导入 JSON 批次
                <input
                  type="file"
                  accept=".json"
                  disabled={pending}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void loadFile(f);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          </section>
        )}
      </main>
    </ClaudeShell>
  );
}
